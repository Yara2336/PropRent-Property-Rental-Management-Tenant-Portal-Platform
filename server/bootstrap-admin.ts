import 'dotenv/config';
import { reissueFirstAdminBootstrap } from './bootstrap.ts';
import { closeDb, initializeSchema } from './db.ts';

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 0 && !args.includes('--reissue')) {
    console.error('Usage: npx tsx server/bootstrap-admin.ts [--reissue]');
    process.exitCode = 1;
    return;
  }

  await initializeSchema();
  const port = Number(process.env.PORT || 3000);
  const result = await reissueFirstAdminBootstrap({ port });
  if (result.status !== 'reissued') {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error('[PropRent Bootstrap ERROR]', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
