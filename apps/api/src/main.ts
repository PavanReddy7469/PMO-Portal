// Must be the first import: loads the local .env before any module reads process.env
import './load-env';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { twoFactorKeyProblem } from './auth/auth.service';
import {
  expressTrustFn,
  isAllowedPeer,
  proxyTrustEnabled,
  trustProxyProblem,
} from './common/proxy-trust';

/** DA-24: true when REDIS_URL carries a password (redis://:password@host:port). */
function redisUrlHasPassword(url: string): boolean {
  try {
    return Boolean(new URL(url).password);
  } catch {
    return false;
  }
}

async function bootstrap() {
  const keyProblem = twoFactorKeyProblem();
  if (process.env.NODE_ENV === 'production') {
    // DA-20: never run production with a missing/placeholder 2FA key
    if (keyProblem) {
      console.error(
        `[startup] ${keyProblem} Generate one with: openssl rand -hex 32`,
      );
      process.exit(1);
    }
    // DA-15: login limits must be shared and survive restarts in production
    if (!process.env.REDIS_URL) {
      console.error(
        '[startup] REDIS_URL must be set in production (login rate limits and the job queue use Redis).',
      );
      process.exit(1);
    }
    // DA-23: production must name the exact proxy address
    if ((process.env.TRUST_PROXY ?? '').trim().toLowerCase() === 'true') {
      console.error(
        '[startup] TRUST_PROXY=true trusts any private-network peer. In production set it to the proxy address (docker-compose.prod.yml does this via CADDY_IP).',
      );
      process.exit(1);
    }
    // DA-24: Redis holds login counters and jobs; it must require a password
    if (
      !redisUrlHasPassword(process.env.REDIS_URL ?? '') &&
      process.env.REDIS_ALLOW_NO_PASSWORD !== 'true'
    ) {
      console.error(
        '[startup] REDIS_URL must include a password in production (redis://:<password>@redis:6379). Set REDIS_PASSWORD in .env.',
      );
      process.exit(1);
    }
  } else if (keyProblem) {
    console.warn(
      `[startup] ${keyProblem} Two-factor authentication will be unavailable until it is set.`,
    );
  }
  // DA-23: TRUST_PROXY must name the proxy address, never a hop count
  const proxyProblem = trustProxyProblem();
  if (proxyProblem) {
    console.error(`[startup] ${proxyProblem}`);
    process.exit(1);
  }

  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api');
  // DA-23: only the configured proxy may supply X-Forwarded-For/-Host, so a
  // client that reaches the API directly cannot forge its address.
  if (proxyTrustEnabled()) {
    app.getHttpAdapter().getInstance().set('trust proxy', expressTrustFn);
  }
  // REQUIRE_PROXY=true: refuse anything that did not come through the proxy
  // (loopback stays allowed for the container health check).
  app.use((req: any, res: any, next: () => void) => {
    if (isAllowedPeer(req.socket?.remoteAddress)) return next();
    res.status(403).json({
      statusCode: 403,
      message: 'Direct access to the API is not allowed. Use the site address.',
    });
  });
  app.use(cookieParser());
  app.use(
    helmet({
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          frameAncestors: ["'none'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
        },
      },
    }),
  );

  app.enableCors({
    origin: process.env.APP_URL || 'http://localhost:5173',
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const port = Number(process.env.PORT) || 3001;
  await app.listen(port);
  console.log(`Superbee PMO API listening on http://localhost:${port}/api`);
}

bootstrap();
