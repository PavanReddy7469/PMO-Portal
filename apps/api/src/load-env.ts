import { existsSync } from 'fs';
import { resolve } from 'path';

/**
 * Local development: load the repository-root .env before anything else is
 * imported (some modules read process.env at import time, e.g. the WebSocket
 * CORS origin). Variables that are already set (Docker, CI, the shell) are
 * never overwritten, and production containers have no .env file, so this is
 * a no-op there.
 *
 * Previously the API only received these values as a side effect of how the
 * Prisma client happened to be generated, which broke after a fresh `npm ci`.
 */
const candidates = [
  resolve(process.cwd(), '.env'), // started from the repo root
  resolve(process.cwd(), '../../.env'), // started from apps/api (npm workspaces)
  resolve(__dirname, '../../../.env'), // apps/api/dist/src or compiled nesting -> repo root
  resolve(__dirname, '../../.env'), // apps/api/src or apps/api/dist -> repo root
];

const loadEnvFile = (process as NodeJS.Process & {
  loadEnvFile?: (path: string) => void;
}).loadEnvFile;

if (process.env.NODE_ENV !== 'production' && typeof loadEnvFile === 'function') {
  const envPath = candidates.find((p) => existsSync(p));
  if (envPath) {
    loadEnvFile(envPath);
  }
}
