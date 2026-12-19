import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { twoFactorKeyProblem } from './auth/auth.service';

async function bootstrap() {
  if (process.env.NODE_ENV === 'production') {
    const problem = twoFactorKeyProblem();
    if (problem) {
      console.error(
        `[startup] ${problem} Generate one with: openssl rand -hex 32`,
      );
      process.exit(1);
    }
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
