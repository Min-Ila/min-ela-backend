import 'reflect-metadata';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createSecureContext } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { DataSource } from 'typeorm';
import { loopback, readLocalConfig } from './config.mjs';

let config;
try {
  config = readLocalConfig(process.env);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

if (config) {
  let app;
  let stage = 'build';
  try {
    await readFile(new URL('../../dist/app.module.js', import.meta.url));

    stage = 'HTTPS certificate and key';
    const cert = await readFile(config.certPath);
    if (!new X509Certificate(cert).checkIP(loopback))
      throw new Error('The certificate must cover the loopback IP.');
    const tls = config.tlsKey.pfxPath
      ? {
          pfx: await readFile(config.tlsKey.pfxPath),
          passphrase: config.tlsKey.passphrase,
        }
      : { cert, key: await readFile(config.tlsKey.keyPath) };
    createSecureContext(tls);

    // Discard ambient application settings before AppModule evaluates ConfigModule.
    // Keep OS settings used by Node and native dependencies in this process only.
    const systemEnv = Object.fromEntries(
      Object.entries(process.env).filter(([name]) =>
        /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE)$/i.test(name),
      ),
    );
    process.env = { ...systemEnv, ...config.appEnv };
    process.chdir(fileURLToPath(new URL('../../', import.meta.url)));

    stage = 'application composition or PostgreSQL connection';
    const { AppModule } = await import('../../dist/app.module.js');
    const { configureApp } = await import('../../dist/config/configure-app.js');
    const { compileLocalIntegration } =
      await import('./local-integration.module.mjs');
    const fixture = config.staffStateDir
      ? await (
          await import('./staff-fixture.mjs')
        ).createStaffFixture(
          config.staffStateDir,
          config.browser.portalOrigin,
          process.cwd(),
        )
      : undefined;
    if (config.bootstrapStaff && !fixture)
      throw new Error(
        'Staff bootstrap requires a private fixture state directory.',
      );
    const module = await compileLocalIntegration(
      AppModule,
      config.browser,
      fixture,
    );
    app = module.createNestApplication({
      httpsOptions: tls,
      logger: false,
      abortOnError: false,
    });

    stage = 'isolated PostgreSQL schema';
    const database = app.get(DataSource);
    const [schema] = await database.query(`
      SELECT current_database() = 'min_ela_frontend_local'
        AND current_user = 'min_ela_frontend_local'
        AND to_regclass('public.migrations') IS NOT NULL
        AND to_regclass('public.auth_sessions') IS NOT NULL
        AND to_regclass('public.role_permissions') IS NOT NULL AS ready
    `);
    if (!schema.ready) throw new Error('Prepare the isolated database first.');

    stage = 'application initialization, Redis, or HTTPS listener';
    configureApp(app);
    if (fixture) app.use(fixture.route, fixture.router);
    app.enableShutdownHooks();
    await app.init();
    if (config.bootstrapStaff) {
      stage = 'disposable Staff bootstrap';
      const { BootstrapService } =
        await import('../../dist/staff-onboarding/bootstrap.service.js');
      const { ProviderOperationWorker } =
        await import('../../dist/auth/provider-operations/provider-operations.module.js');
      await fixture.bootstrap(
        app.get(BootstrapService),
        app.get(ProviderOperationWorker),
      );
      stage = 'HTTPS listener';
    }
    await app.listen(config.port, loopback);
    console.log(
      `Local frontend integration listening at https://${loopback}:${config.port} (${fixture ? 'R0–R9 and Pricing' : 'R0 only'}).`,
    );
  } catch {
    // Database/provider exceptions can contain connection details.
    console.error(`Local frontend startup failed during ${stage}.`);
    if (app) await app.close().catch(() => undefined);
    process.exitCode = 1;
  }
}
