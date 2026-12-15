import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { AppRole } from '@prisma/client';
import {
  assertAllowedUploadFilename,
  FilesService,
  getRealExtension,
} from '../src/files/files.service';
import { ProjectRole } from '@superbee/shared';

describe('BR-40 & BR-41: File Upload Allowlist & Legacy Markup Download', () => {
  it('BR-40: refuses SVG and markup extensions, accepts report.svg.pdf', () => {
    const blocked = [
      'diagram.svg',
      'icon.SVGZ',
      'page.html',
      'doc.htm',
      'data.xml',
      'app.xhtml',
      'sheet.xslt',
    ];
    for (const name of blocked) {
      expect(() => assertAllowedUploadFilename(name)).toThrow(BadRequestException);
    }

    expect(getRealExtension('report.svg.pdf')).toBe('pdf');
    expect(assertAllowedUploadFilename('report.svg.pdf')).toBe('pdf');
    expect(assertAllowedUploadFilename('screenshot.png')).toBe('png');
  });

  it('BR-41: legacy markup files force download disposition', async () => {
    const prisma: any = {
      attachment: {
        findUnique: vi.fn().mockResolvedValue({
          id: 1,
          projectId: 1,
          originalName: 'legacy.svg',
          mimeType: 'image/svg+xml',
          isMarkupLegacy: true,
        }),
      },
    };
    const projectsService: any = {
      assertProjectAccess: vi.fn().mockResolvedValue(ProjectRole.VIEWER),
    };
    const service = new FilesService(prisma, projectsService);

    const res = await service.getFileForDownload(1, {
      id: 1,
      username: 'v',
      email: 'v@sb.test',
      name: 'Viewer',
      employeeId: null,
      appRole: AppRole.USER,
      mustChangePassword: false,
      twoFactorEnabled: false,
      isLdap: false,
      authMethod: 'session',
    });

    expect(res.forceDownload).toBe(true);
  });
});
