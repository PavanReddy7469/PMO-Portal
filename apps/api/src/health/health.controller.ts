import {
  Controller,
  Get,
  Headers,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Public } from '../auth/roles.decorator';

@Controller('health')
export class HealthController {
  /**
   * BR-43: The health check answers 404 unless a token is configured on the server
   * and sent with the request via X-Healthcheck-Token (constant-time comparison).
   */
  @Public()
  @Get()
  check(@Headers('x-healthcheck-token') token?: string) {
    const configuredToken = process.env.HEALTHCHECK_TOKEN;
    if (!configuredToken || !token) {
      throw new NotFoundException();
    }

    const a = Buffer.from(token);
    const b = Buffer.from(configuredToken);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new NotFoundException();
    }

    return {
      status: 'ok',
      timezone: 'Asia/Kolkata',
      timestamp: new Date().toISOString(),
    };
  }
}
