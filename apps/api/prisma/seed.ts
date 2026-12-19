import '../src/load-env';
import { PrismaClient, AppRole, AircraftType, TaskStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { ProjectRole, DEFAULT_PROJECT_COLUMNS } from '@superbee/shared';

const prisma = new PrismaClient();

async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_SEED !== 'true') {
    throw new Error('Refusing to run demo seed in production without ALLOW_SEED=true.');
  }

  const envPassword = process.env.SEED_PASSWORD;
  if (!envPassword && process.env.NODE_ENV === 'production') {
    throw new Error('SEED_PASSWORD must be set explicitly.');
  }
  const defaultPassword = envPassword || crypto.randomBytes(12).toString('base64url');
  if (!envPassword) {
    console.log(`[seed] Generated one-time dev seed password: ${defaultPassword}`);
  }
  const passwordHash = await argon2.hash(defaultPassword);
  const requireChange = !envPassword;

  // Two admin accounts from Day 1 (Rebuild Plan) + one test user per role
  const seedUsers = [
    {
      username: 'sudheep',
      email: 'sudheep@superbeeaeronautics.com',
      name: 'Sudheep',
      employeeId: 'SB001',
      appRole: AppRole.ADMINISTRATOR,
      mustChangePassword: requireChange,
    },
    {
      username: 'admin2',
      email: 'admin2@superbeeaeronautics.com',
      name: 'Pavan Admin',
      employeeId: 'SB002',
      appRole: AppRole.ADMINISTRATOR,
      mustChangePassword: requireChange,
    },
    {
      username: 'pm_user',
      email: 'pm@superbeeaeronautics.com',
      name: 'Priya PM',
      employeeId: 'SB003',
      appRole: AppRole.MANAGER,
      mustChangePassword: requireChange,
    },
    {
      username: 'tl_user',
      email: 'tl@superbeeaeronautics.com',
      name: 'Rahul Lead',
      employeeId: 'SB004',
      appRole: AppRole.USER,
      mustChangePassword: requireChange,
    },
    {
      username: 'eng_user',
      email: 'eng@superbeeaeronautics.com',
      name: 'Aarav Engineer',
      employeeId: 'SB005',
      appRole: AppRole.USER,
      mustChangePassword: false,
    },
    {
      username: 'member_user',
      email: 'member@superbeeaeronautics.com',
      name: 'Meera Member',
      employeeId: 'SB006',
      appRole: AppRole.USER,
      mustChangePassword: false,
    },
    {
      username: 'viewer_user',
      email: 'viewer@superbeeaeronautics.com',
      name: 'Vikram Viewer',
      employeeId: 'SB007',
      appRole: AppRole.USER,
      mustChangePassword: false,
    },
  ];

  const userMap: Record<string, number> = {};
  for (const u of seedUsers) {
    const user = await prisma.user.upsert({
      where: { username: u.username },
      update: {},
      create: {
        ...u,
        passwordHash,
      },
    });
    userMap[u.username] = user.id;
  }

  // Seed default MC01 project with all roles assigned
  const existingProject = await prisma.project.findUnique({
    where: { code: 'MC01' },
  });

  if (!existingProject) {
    const project = await prisma.project.create({
      data: {
        name: 'MultiCopter Alpha',
        code: 'MC01',
        projectType: AircraftType.MC,
        description: 'Seeded flagship MultiCopter development project',
        ownerId: userMap['pm_user'],
        columns: {
          create: DEFAULT_PROJECT_COLUMNS.map((c) => ({
            name: c.name,
            status: c.status as TaskStatus,
            position: c.position,
          })),
        },
        members: {
          create: [
            { userId: userMap['pm_user'], role: ProjectRole.PROJECT_MANAGER },
            { userId: userMap['tl_user'], role: ProjectRole.TEAM_LEAD },
            { userId: userMap['eng_user'], role: ProjectRole.ENGINEER },
            { userId: userMap['member_user'], role: ProjectRole.PROJECT_MEMBER },
            { userId: userMap['viewer_user'], role: ProjectRole.VIEWER },
          ],
        },
      },
    });
    console.log(`Seeded project ${project.code} (${project.name})`);
  }

  console.log('Seed completed: 7 users across all 6 roles.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
