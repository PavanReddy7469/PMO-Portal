/**
 * DA-21: re-encrypt every stored 2FA secret with the CURRENT key, so an old key
 * can be retired safely without waiting for each user to sign in.
 *
 * Usage (keep the old key in TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS while running):
 *   Local:      npm run 2fa:reencrypt --workspace=apps/api [-- --dry-run]
 *   Container:  docker compose -f docker-compose.prod.yml exec api \
 *                 node apps/api/dist/scripts/reencrypt-2fa.js [--dry-run]
 *
 * Exits with code 1 if any secret could not be read with the configured keys;
 * in that case do NOT remove TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS yet.
 */
import '../load-env';
import { PrismaClient } from '@prisma/client';
import {
  decryptTwoFactorSecretWithMeta,
  encryptTwoFactorSecret,
  twoFactorKeyProblem,
} from '../auth/auth.service';

export interface ReencryptResult {
  total: number;
  reencrypted: number;
  alreadyCurrent: number;
  unreadable: { id: number; username: string; reason: string }[];
}

export async function reencryptAllTwoFactorSecrets(
  prisma: Pick<PrismaClient, 'user'>,
  dryRun = false,
): Promise<ReencryptResult> {
  const users = await prisma.user.findMany({
    where: { twoFactorSecret: { not: null } },
    select: { id: true, username: true, twoFactorSecret: true },
  });
  const result: ReencryptResult = {
    total: users.length,
    reencrypted: 0,
    alreadyCurrent: 0,
    unreadable: [],
  };
  for (const u of users) {
    try {
      const { secret, needsReencrypt } = decryptTwoFactorSecretWithMeta(u.twoFactorSecret as string);
      if (!needsReencrypt) {
        result.alreadyCurrent += 1;
        continue;
      }
      if (!dryRun) {
        await prisma.user.update({
          where: { id: u.id },
          data: { twoFactorSecret: encryptTwoFactorSecret(secret) },
        });
      }
      result.reencrypted += 1;
    } catch (err) {
      result.unreadable.push({
        id: u.id,
        username: u.username,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return result;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const problem = twoFactorKeyProblem();
  if (problem) {
    console.error(`[2fa:reencrypt] ${problem}`);
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const r = await reencryptAllTwoFactorSecrets(prisma, dryRun);
    console.log(
      `[2fa:reencrypt]${dryRun ? ' (dry run)' : ''} ${r.total} secret(s): ` +
        `${r.reencrypted} ${dryRun ? 'would be ' : ''}re-encrypted, ${r.alreadyCurrent} already on the current key, ` +
        `${r.unreadable.length} unreadable.`,
    );
    for (const u of r.unreadable) {
      console.error(`  unreadable: user ${u.id} (${u.username}): ${u.reason}`);
    }
    if (r.unreadable.length > 0) {
      console.error(
        '[2fa:reencrypt] Keep TWO_FACTOR_ENCRYPTION_KEY_PREVIOUS configured until this reports 0 unreadable. ' +
          'For a user whose secret cannot be recovered, another administrator can clear their 2FA with ' +
          'POST /api/users/<id>/2fa/reset (audited); the user then signs in with their password and enrols again.',
      );
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  void main();
}
