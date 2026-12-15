import {
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import * as fs from 'fs';
import { AuthenticatedUser, CurrentUser } from '../auth/roles.decorator';
import { FilesService } from './files.service';

@Controller()
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Get('tasks/:taskId/files')
  list(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.filesService.listTaskFiles(taskId, user);
  }

  @Post('tasks/:taskId/files')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: (Number(process.env.MAX_UPLOAD_MB) || 100) * 1024 * 1024 },
    }),
  )
  upload(
    @Param('taskId', ParseIntPipe) taskId: number,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.filesService.uploadTaskFile(taskId, user, file);
  }

  @Get('files/:fileId/download')
  async download(
    @Param('fileId', ParseIntPipe) fileId: number,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ) {
    const { file, forceDownload } = await this.filesService.getFileForDownload(
      fileId,
      user,
    );

    const disposition =
      forceDownload || !file.mimeType.startsWith('image/')
        ? 'attachment'
        : 'inline';

    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${encodeURIComponent(file.originalName)}"`,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    fs.createReadStream(file.storagePath).pipe(res);
  }

  @Delete('tasks/:taskId/files/:fileId')
  remove(
    @Param('taskId', ParseIntPipe) taskId: number,
    @Param('fileId', ParseIntPipe) fileId: number,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.filesService.deleteTaskFile(taskId, fileId, user);
  }
}
