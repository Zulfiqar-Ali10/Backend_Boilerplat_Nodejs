import prisma from '../packages/libs/prisma';
import { seedAdmin } from './seeds/admin.seed';

// Add project seeds (lookups, default settings, demo data) in ./seeds and call them here.
// Every seed must be safe to run more than once (use upsert).
async function main() {
  console.log('Starting database seed...');

  await seedAdmin();

  console.log('Database seed completed');
}

main()
  .catch(e => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
