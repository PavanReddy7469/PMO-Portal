import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { AuthenticatedUser } from '../auth/roles.decorator';
import {
  canPerformAction,
  FORBIDDEN_UPLOAD_EXTENSIONS,
} from '@superbee/shared';

/**
 * BR-40: Extract real final extension (so report.svg.pdf -> pdf).
 */
export function getRealExtension(filename: string): string {
  const base = path.basename(filename.trim());
  const idx = base.lastIndexOf('.');
  if (idx === -1 || idx === base.length - 1) return '';
  return base.slice(idx + 1).toLowerCase();
}

/**
 * Strip path separators, control characters, quotes, and newlines to prevent header injection.
 */
export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw || 'file');
  return base.replace(/[\r\n\0"\\/]/g, '_').trim() || 'file';
}

export function assertAllowedUploadFilename(filename: string): string {
  const ext = getRealExtension(filename);
  if (FORBIDDEN_UPLOAD_EXTENSIONS.has(ext)) {
    throw new BadRequestException(
      `Files of type .${ext} are refused for security reasons (BR-40).`,
    );
  }
  return ext;
}

@Injectable()
export class FilesService {
  private readonly uploadDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly projectsService: ProjectsService,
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

    // BR-40: Refuse forbidden markup extensions
    const safeOriginalName = sanitizeFilename(file.originalname);
    const ext = assertAllowedUploadFilename(safeOriginalName);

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
        mimeType: file.mimetype || 'application/octet-stream',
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
