import { prepareFileEvidence } from './prepare-file-evidence.js';
import { QueryFailedError } from 'typeorm';

if (process.argv.length !== 3 || process.argv[2] !== '--apply') {
  console.error(
    'Use --apply after stopping File and Catalog writers and verifying the database backup.',
  );
  process.exitCode = 1;
} else {
  try {
    const { default: db } = await import('./data-source.js');
    await db.initialize();
    try {
      console.log(JSON.stringify(await prepareFileEvidence(db)));
    } finally {
      await db.destroy();
    }
  } catch (error) {
    const code: unknown =
      error instanceof QueryFailedError ? error.driverError.code : undefined;
    const diagnostic =
      typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)
        ? ` (PostgreSQL SQLSTATE ${code})`
        : '';
    console.error(
      `File evidence preparation failed${diagnostic}. Check migration history, database availability, maintenance locks and legacy metadata before retrying.`,
    );
    process.exitCode = 1;
  }
}
