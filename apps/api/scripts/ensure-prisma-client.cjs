/**
 * Generates the Prisma client only when it is missing or out of date with
 * prisma/schema.prisma (for example right after a clean `npm ci`).
 * When the client is current this does nothing, so it never touches the
 * engine files a running dev server has open (avoids Windows EPERM locks).
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const apiDir = path.resolve(__dirname, '..');
const schemaPath = path.join(apiDir, 'prisma', 'schema.prisma');

function generatedSchemaPath() {
  try {
    const clientPkg = require.resolve('@prisma/client/package.json', { paths: [apiDir] });
    return path.join(path.dirname(clientPkg), '..', '..', '.prisma', 'client', 'schema.prisma');
  } catch {
    return null;
  }
}

function isCurrent() {
  // prisma generate writes a copy of the schema next to the client; the client
  // is current when that copy exists and is newer than prisma/schema.prisma.
  // (Prisma reformats the copy, so the contents cannot be compared directly.)
  const generated = generatedSchemaPath();
  if (!generated || !fs.existsSync(generated)) return false;
  try {
    return fs.statSync(generated).mtimeMs >= fs.statSync(schemaPath).mtimeMs;
  } catch {
    return false;
  }
}

if (isCurrent()) {
  process.exit(0);
}

console.log('[prisma] Client missing or out of date - running `prisma generate`...');
const result = spawnSync('npx', ['prisma', 'generate'], {
  cwd: apiDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});
if (result.status !== 0) {
  console.warn(
    '[prisma] `prisma generate` failed. If a dev server is running, stop it and run `npm run prisma:generate` once.',
  );
  process.exit(result.status ?? 1);
}
