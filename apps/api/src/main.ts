// Must be the first import: loads the local .env before any module reads process.env
import './load-env';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { twoFactorKeyProblem } from './auth/auth.service';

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
  } else if (keyProblem) {
    console.warn(
      `[startup] ${keyProblem} Two-factor authentication will be unavailable until it is set.`,
    );
  }

  const app = await NestFactory.create(AppModule);

  app.setGlobalPrefix('api');
  if (process.env.TRUST_PROXY === 'true') {
    app.getHttpAdapter().getInstance().set('trust proxy', 1);
  }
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
