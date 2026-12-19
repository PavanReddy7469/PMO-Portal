import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuditService } from '../common/audit.service';
import { AuthenticatedUser } from '../auth/roles.decorator';
import {
  canPerformAction,
  FORBIDDEN_UPLOAD_EXTENSIONS,
} from '@superbee/shared';

const ALLOWED_UPLOAD_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'pdf',
  'csv',
  'md',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
  'step',
  'stp',
  'iges',
  'igs',
  'dxf',
  'dwg',
  'stl',
]);

/**
 * BR-40: Extract real final extension (strip trailing dots/whitespace so "a.svg." -> "svg").
 */
export function getRealExtension(filename: string): string {
  const base = path.basename(filename.trim()).replace(/\.+$/, '');
  const idx = base.lastIndexOf('.');
  if (idx === -1 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

/**
 * Strip path separators, control characters, quotes, and newlines to prevent header injection.
 */
export const MAX_UPLOAD_FILENAME_LENGTH = 255;

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw || 'file');
  const cleaned = base.replace(/[\r\n\0"\\/]/g, '_').trim() || 'file';
  if (cleaned.length <= 180) return cleaned;
  const ext = path.extname(cleaned);
  return cleaned.slice(0, 180 - ext.length) + ext;
}

export function assertAllowedUploadFilename(filename: string): string {
  const ext = getRealExtension(filename);
  if (FORBIDDEN_UPLOAD_EXTENSIONS.has(ext) || !ALLOWED_UPLOAD_EXTENSIONS.has(ext)) {
    throw new BadRequestException(
      `Files of type .${ext || 'unknown'} are refused for security reasons (BR-40).`,
    );
  }
  return ext;
}

export function detectSafeMimeType(ext: string, buffer?: Buffer): string {
  if (buffer && buffer.length >= 4) {
    // Reject SVG/HTML/XML/JS markup disguised with a safe extension
    const head = buffer.subarray(0, 4096).toString('utf8').trimStart().toLowerCase();
    if (
      /<(svg|html|head|body|script|iframe|object|embed)\b/.test(head) ||
      head.includes('<!doctype html') ||
      /\bon(load|error|click)\s*=/.test(head)
    ) {
      throw new BadRequestException(
        'Markup or script content inside an uploaded file is refused (BR-40).',
      );
    }

    // PNG magic bytes: 89 50 4E 47
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      return 'image/png';
    }
    // JPEG magic bytes: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    // GIF magic bytes: GIF8
    if (buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
      return 'image/gif';
    }
    // WEBP magic bytes: RIFF....WEBP
    if (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }
    // PDF magic bytes: %PDF (reject active JS / OpenAction / Launch actions)
    if (buffer.subarray(0, 4).toString('ascii') === '%PDF') {
      const pdfSample = buffer.subarray(0, 65536).toString('latin1');
      if (/\/(JavaScript|JS|OpenAction|Launch)\b/i.test(pdfSample)) {
        throw new BadRequestException(
          'PDF files containing embedded JavaScript or auto-launch actions are refused.',
        );
      }
      return 'application/pdf';
    }
  }

  if (ext === 'txt') return 'text/plain; charset=utf-8';
  if (ext === 'csv') return 'text/csv; charset=utf-8';
  if (ext === 'md') return 'text/markdown; charset=utf-8';
  return 'application/octet-stream';
}

@Injectable()
export class FilesService {
  private readonly uploadDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
    @Optional() private readonly audit?: AuditService,
  ) {
    this.uploadDir = path.resolve(
      process.env.UPLOAD_DIR || './storage/uploads',
    );
    fs.mkdirSync(this.uploadDir, { recursive: true });
  }

  async uploadTaskFile(
    taskId: number,
    user: AuthenticatedUser,
    file: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file uploaded.');
    }
    // DA-16: hard cap on the uploaded name (names of 181-255 characters are
    // still accepted and shortened to 180 by sanitizeFilename)
    if ((file.originalname ?? '').length > MAX_UPLOAD_FILENAME_LENGTH) {
      throw new BadRequestException(
        `File name is too long (maximum ${MAX_UPLOAD_FILENAME_LENGTH} characters). Please rename the file and try again.`,
      );
    }

    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');

    const role = await this.projectsService.assertProjectAccess(
      task.projectId,
      user,
    );
    // BR-26: Same permission as editing task / documents tab
    if (
      !canPerformAction('task:edit', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee: task.assigneeId === user.id,
      })
    ) {
      throw new ForbiddenException(
        'You do not have permission to upload files to this task (BR-26).',
      );
    }

    // BR-40: Enforce allow-list and server-side MIME / magic-byte verification
    const safeOriginalName = sanitizeFilename(file.originalname);
    const ext = assertAllowedUploadFilename(safeOriginalName);
    const verifiedMime = detectSafeMimeType(ext, file.buffer);

    const safeFilename = `${crypto.randomUUID()}${ext ? `.${ext}` : ''}`;
    const projectDir = path.join(this.uploadDir, String(task.projectId));
    fs.mkdirSync(projectDir, { recursive: true });
    const fullPath = path.join(projectDir, safeFilename);
    fs.writeFileSync(fullPath, file.buffer);

    return this.prisma.attachment.create({
      data: {
        projectId: task.projectId,
        taskId: task.id,
        uploaderId: user.id,
        filename: safeFilename,
        originalName: safeOriginalName,
        mimeType: verifiedMime,
        sizeBytes: file.size,
        storagePath: fullPath,
        isMarkupLegacy: false,
      },
    });
  }

  async listTaskFiles(taskId: number, user: AuthenticatedUser) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('Task not found.');
    await this.projectsService.assertProjectAccess(task.projectId, user);

    return this.prisma.attachment.findMany({
      where: { taskId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        isMarkupLegacy: true,
        createdAt: true,
        uploader: { select: { id: true, name: true, employeeId: true } },
      },
    });
  }

  async getFileForDownload(fileId: number, user: AuthenticatedUser) {
    const file = await this.prisma.attachment.findUnique({
      where: { id: fileId },
    });
    if (!file) throw new NotFoundException('File not found.');

    await this.projectsService.assertProjectAccess(file.projectId, user);

    if (file.storagePath) {
      const resolved = path.resolve(file.storagePath);
      if (!resolved.startsWith(this.uploadDir + path.sep)) {
        throw new ForbiddenException('Invalid file storage path.');
      }
    }

    const ext = getRealExtension(file.originalName);
    // BR-41: Legacy markup files (or any markup) must be served as attachment, never inline
    const forceDownload =
      file.isMarkupLegacy || FORBIDDEN_UPLOAD_EXTENSIONS.has(ext);

    await this.audit?.log({
      actorId: user.id,
      action: 'FILE_DOWNLOADED',
      entityType: 'Attachment',
      entityId: file.id,
      metadata: { projectId: file.projectId, originalName: file.originalName },
    });

    return { file, forceDownload };
  }

  async deleteTaskFile(
    taskId: number,
    fileId: number,
    user: AuthenticatedUser,
  ) {
    const file = await this.prisma.attachment.findUnique({
      where: { id: fileId },
      include: { task: true },
    });
    // BR-26: File must belong to that task
    if (!file || file.taskId !== taskId) {
      throw new NotFoundException('File not found on this task (BR-26).');
    }

    const role = await this.projectsService.assertProjectAccess(
      file.projectId,
      user,
    );
    if (
      !canPerformAction('task:edit', {
        appRole: user.appRole,
        projectRole: role,
        isTaskAssignee: file.task.assigneeId === user.id,
      })
    ) {
      throw new ForbiddenException(
        'You do not have permission to delete files from this task (BR-26).',
      );
    }

    if (fs.existsSync(file.storagePath)) {
      fs.unlinkSync(file.storagePath);
    }
    await this.prisma.attachment.delete({ where: { id: fileId } });
    return { ok: true };
  }
}
