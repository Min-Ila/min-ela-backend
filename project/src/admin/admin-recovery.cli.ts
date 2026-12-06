import process from 'node:process';
import {
  productionAdminRelease,
  productionRecoveryRehearsed,
} from './admin-release.js';

if (!productionAdminRelease.R0 || !productionRecoveryRehearsed) {
  process.stderr.write(
    'Emergency Admin recovery is disabled pending R0 authorization and a controlled recovery rehearsal.\n',
  );
  process.exitCode = 1;
} else {
  try {
    const { runOperationalRecovery } =
      await import('./admin-recovery.operational.js');
    process.stdout.write(JSON.stringify(await runOperationalRecovery()) + '\n');
  } catch {
    process.stderr.write('Emergency Admin recovery could not be confirmed.\n');
    process.exitCode = 1;
  }
}
