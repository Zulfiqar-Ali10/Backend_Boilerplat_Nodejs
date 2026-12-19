// Seeds the Super Admin account for the web admin panel
// Run: npm run db:seed (called from prisma/seed.ts)
//
// Credentials come from .env (never hardcoded):
//   ADMIN_EMAIL=admin@example.com
//   ADMIN_PASSWORD=ChangeMe123      (min 8 chars, 1 uppercase, 1 number)
//   ADMIN_NAME=Super Admin          (optional)
//
// An existing account is promoted to SUPER_ADMIN; its password is only replaced
// when ADMIN_RESET_PASSWORD=true.

import prisma from '../../packages/libs/prisma';
import { hashPassword } from '../../packages/utils/helpers/auth.helper';
import { UserRole, UserStatus } from '@prisma/client';

const PASSWORD_RULE = /^(?=.*[A-Z])(?=.*\d).{8,128}$/;

export async function seedAdmin(): Promise<void> {
  console.log('Seeding admin user...');

  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const fullName = process.env.ADMIN_NAME?.trim() || 'Super Admin';
  const resetPassword = process.env.ADMIN_RESET_PASSWORD === 'true';

  if (!email || !password) {
    console.log('ADMIN_EMAIL / ADMIN_PASSWORD not set - skipping admin seed');
    return;
  }
  if (!PASSWORD_RULE.test(password)) {
    throw new Error(
      'ADMIN_PASSWORD must be at least 8 characters with 1 uppercase letter and 1 number'
    );
  }

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  const passwordHash =
    !existing || resetPassword ? await hashPassword(password) : undefined;
  const now = new Date();

  const adminFields = {
    role: UserRole.SUPER_ADMIN,
    status: UserStatus.ACTIVE,
    isActive: true,
    isVerified: true,
    isDeleted: false,
    requiresSetup: false,
  };

  await prisma.user.upsert({
    where: { email },
    update: {
      ...adminFields,
      ...(passwordHash && { passwordHash, passwordChangedAt: now }),
      profile: {
        upsert: {
          create: { fullName },
          update: {},
        },
      },
    },
    create: {
      email,
      passwordHash,
      emailVerifiedAt: now,
      ...adminFields,
      profile: { create: { fullName } },
    },
  });

  console.log(
    existing
      ? `Admin ${email} updated${resetPassword ? ' (password reset)' : ''}`
      : `Admin ${email} created`
  );
}
