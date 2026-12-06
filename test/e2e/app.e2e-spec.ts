import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { IsString } from 'class-validator';
import type { Server } from 'node:http';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ActiveAccount,
  IdentityOnly,
  RequirePermission,
} from '../../project/src/auth/access-policy.js';
import { Auth0Service } from '../../project/src/auth0/auth0.service.js';
import { RateLimit } from '../../project/src/auth/http-rate-limiter.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import { BusinessException } from '../../project/src/common/exceptions/business.exception.js';
import { configureApp } from '../../project/src/config/configure-app.js';
import { RedisService } from '../../project/src/redis/redis.service.js';
import { PermissionScope } from '../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../project/src/roles/role-code.enum.js';
import { RolesService } from '../../project/src/roles/roles.service.js';
import { UserStatus } from '../../project/src/users/user-status.enum.js';
import { UsersService } from '../../project/src/users/users.service.js';

class SampleBody {
  @IsString()
  name!: string;
}

@Controller('test')
class TestController {
  @Get('unmarked')
  unmarked() {
    return { reached: true };
  }

  @IdentityOnly()
  @Get('identity')
  identity() {
    return { reached: true };
  }

  @ActiveAccount()
  @Get('account')
  account() {
    return { reached: true };
  }

  @RequirePermission('refunds.complete', [PermissionScope.ALL])
  @Get('permission')
  permission() {
    return { reached: true };
  }

  @IdentityOnly()
  @RateLimit('registration')
  @Get('rate')
  rate() {
    return { reached: true };
  }

  @IdentityOnly()
  @Post('validate')
  @HttpCode(200)
  validate(@Body() body: SampleBody) {
    return body;
  }
}

describe('HTTP application (e2e)', () => {
  let app: NestExpressApplication<Server> | undefined;
  const database = {
    isInitialized: true,
    migrations: [{ name: 'Current1796342400003' }],
    options: { type: 'postgres' },
    entityMetadatas: [],
    getRepository: vi.fn(),
    query: vi.fn(),
    transaction: vi.fn(
      (work: (manager: { query: typeof databaseQuery }) => unknown) =>
        work({ query: databaseQuery }),
    ),
    destroy: vi.fn(),
  };
  const databaseQuery = vi.fn();
  const evalQuota = vi.fn<(...args: unknown[]) => Promise<number>>();
  const redis = { ping: vi.fn(), getClient: () => ({ eval: evalQuota }) };
  const jwt = { verifyAccessToken: vi.fn() };
  const users = {
    findByAuth0Id: vi.fn(),
    findContactAccount: vi.fn(),
    updateContact: vi.fn(),
  };
  const auth0 = { findUserById: vi.fn() };
  const roles = { getPermissionScope: vi.fn() };
  const auth = { Authorization: 'Bearer fixture-access-token' };
  const subject = 'auth0|fixture';
  const account = {
    id: 'local-id',
    email: 'fixture@example.com',
    roleId: 1,
    role: { id: 1, code: RoleCode.CUSTOMER },
    status: UserStatus.ACTIVE,
  };

  beforeAll(async () => {
    // ConfigModule bypasses .env under NODE_ENV=test. Stubs supply the whole
    // runtime config and replace every provider that could connect externally.
    const environment = {
      NODE_ENV: 'test',
      PORT: '3000',
      DB_HOST: '127.0.0.1',
      DB_PORT: '5432',
      DB_USERNAME: 'fake',
      DB_PASSWORD: 'fake',
      DB_DATABASE: 'fake',
      REDIS_URL: 'redis://127.0.0.1:6379/15',
      AUTH0_DOMAIN: 'fixture.example',
      AUTH0_AUDIENCE: 'https://api.fixture.example',
      AUTH0_ALLOWED_CLIENT_IDS: 'fixture-spa',
      AUTH0_CUSTOMER_CLIENT_IDS: 'fixture-spa',
      AUTH0_CUSTOMER_CONNECTIONS: 'fixture-cn,google-oauth2',
      AUTH0_ACCESS_CLAIM_NAMESPACE: '',
      AUTH0_RECENT_AUTHENTICATION_ENABLED: 'false',
      AUTH0_MANAGEMENT_CLIENT_ID: 'fixture-management',
      AUTH0_MANAGEMENT_CLIENT_SECRET: 'fake',
      AUTH0_MANAGEMENT_AUDIENCE: 'https://fixture.example/api/v2/',
      MSGPLUS_API_KEY: 'fake',
      MSGPLUS_BASE_URL: 'https://sms.msgplus.tech/api/v1',
      MSGPLUS_SENDER_NAME: 'fixture',
      MSGPLUS_TEMPLATE_ID: '3',
      OTP_HMAC_SECRET: 'b'.repeat(64),
      CORS_ALLOWED_ORIGINS: 'https://ui.fixture.example',
      CORS_ALLOW_CREDENTIALS: 'false',
      TRUSTED_PROXY_ADDRESSES: '',
      HTTP_BODY_LIMIT_BYTES: '1024',
      HTTP_RATE_LIMIT_WINDOW_SECONDS: '60',
      SWAGGER_ENABLED: 'false',
    };
    for (const [key, value] of Object.entries(environment))
      vi.stubEnv(key, value);

    const { AppModule } = await import('../../project/src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestController],
    })
      .overrideProvider(getDataSourceToken())
      .useValue(database)
      .overrideProvider(RedisService)
      .useValue(redis)
      .overrideProvider(JwtVerificationService)
      .useValue(jwt)
      .overrideProvider(Auth0Service)
      .useValue(auth0)
      .overrideProvider(UsersService)
      .useValue(users)
      .overrideProvider(RolesService)
      .useValue(roles)
      .compile();

    app = module.createNestApplication<NestExpressApplication<Server>>({
      logger: false,
    });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  beforeEach(() => {
    vi.resetAllMocks();
    databaseQuery.mockImplementation(async (sql: string) =>
      sql.includes('FROM public.migrations')
        ? [{ name: 'Current1796342400003', timestamp: '1796342400003' }]
        : [{ ledger: true, served: true }],
    );
    redis.ping.mockResolvedValue(true);
    evalQuota.mockResolvedValue(0);
    jwt.verifyAccessToken.mockResolvedValue({
      auth0Id: subject,
      clientId: 'fixture-spa',
    });
    users.findByAuth0Id.mockResolvedValue(account);
    roles.getPermissionScope.mockResolvedValue(PermissionScope.ALL);
  });

  function http() {
    if (!app) throw new Error('HTTP fixture failed to initialize');
    return request(app.getHttpServer());
  }

  it('keeps phone changes unavailable without configured recent authentication', async () => {
    roles.getPermissionScope.mockResolvedValue(PermissionScope.OWN);
    jwt.verifyAccessToken.mockResolvedValue({
      auth0Id: subject,
      clientId: 'fixture-spa',
      recentAuthentication: {
        authenticatedAt: Math.floor(Date.now() / 1000),
        connection: 'fixture-cn',
        tokenBinding: 'fixture',
      },
    });
    await http()
      .post('/v1/me/phone/current/send-otp')
      .set(auth)
      .send({ newPhone: '0900000002' })
      .expect(503, {
        error: {
          code: 'RECENT_AUTHENTICATION_UNAVAILABLE',
          message: 'Recent authentication is unavailable',
          details: [],
        },
      });
  });

  it('keeps social contact step-up disabled by default', async () => {
    roles.getPermissionScope.mockResolvedValue(PermissionScope.OWN);
    jwt.verifyAccessToken.mockResolvedValue({
      auth0Id: 'google-oauth2|fixture',
      connection: 'google-oauth2',
      clientId: 'fixture-spa',
      expiresAt: Math.floor(Date.now() / 1000) + 60,
      tokenBinding: 'a'.repeat(64),
    });
    await http()
      .post('/v1/me/phone/current/send-otp')
      .set(auth)
      .send({ newPhone: '0900000002' })
      .expect(503)
      .expect(({ body }) =>
        expect(body.error.code).toBe('SOCIAL_CONTACT_STEP_UP_UNAVAILABLE'),
      );
    await http()
      .post('/v1/me/contacts/email/send-otp')
      .set(auth)
      .expect(503)
      .expect(({ body }) =>
        expect(body.error.code).toBe('SOCIAL_EMAIL_SYNC_UNAVAILABLE'),
      );
    expect(auth0.findUserById).not.toHaveBeenCalled();
  });

  it('only accepts legacy registration and no-op email sync with an eligible provider identity', async () => {
    const profile = {
      auth0Id: subject,
      blocked: false,
      emailVerified: true,
      email: account.email,
      identities: [
        { provider: 'auth0', userId: 'fixture', connection: 'fixture-cn' },
      ],
    };
    auth0.findUserById.mockResolvedValue(profile);
    users.findContactAccount.mockResolvedValue({
      user: account,
      revision: '1',
    });
    roles.getPermissionScope.mockResolvedValue(PermissionScope.OWN);
    const status = () => http().post('/v1/auth/registration-status').set(auth);
    const sync = () => http().post('/v1/me/contacts/sync').set(auth);
    await status().expect(200, { status: 'COMPLETED' });
    await sync().expect(200, { status: 'unchanged' });
    profile.email = 'new-fixture@example.com';
    await sync()
      .expect(503)
      .expect(({ body }) =>
        expect(body.error.code).toBe('RECENT_AUTHENTICATION_UNAVAILABLE'),
      );
    expect(users.updateContact).not.toHaveBeenCalled();
    profile.identities[0].connection = 'unexpected-connection';
    await status().expect(403);
    await sync().expect(403);
  });

  it('versions health routes and leaves RBAC controllers inactive', async () => {
    await http()
      .get('/v1/health/live')
      .expect(200, { status: 'ok' })
      .expect('X-Request-Id', /^[a-f\d-]{36}$/);
    await http().get('/v1/health/ready').expect(200, { status: 'ok' });
    await http().get('/health/live').expect(404);
    await http().get('/').expect(404);
    await http().get('/docs').expect(404);
    await http().get('/v1/admin/roles').set(auth).expect(404);
    await http().get('/v1/admin/permissions').set(auth).expect(404);
    expect(jwt.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('requests authentication by default and rejects authenticated routes lacking a policy', async () => {
    await http().get('/v1/test/unmarked').expect(401);
    await http().get('/v1/test/unmarked').set(auth).expect(403);
    expect(users.findByAuth0Id).not.toHaveBeenCalled();
  });

  it('authenticates identity-only access without looking up a local account', async () => {
    await http().get('/v1/test/identity').expect(401);
    await http().get('/v1/test/identity').set(auth).expect(200);
    expect(jwt.verifyAccessToken).toHaveBeenCalledExactlyOnceWith(
      'fixture-access-token',
    );
    expect(users.findByAuth0Id).not.toHaveBeenCalled();
  });

  it.each([null, UserStatus.SUSPENDED, UserStatus.DEACTIVATED])(
    'denies protected accounts with status %s',
    async (status) => {
      users.findByAuth0Id.mockResolvedValue(
        status ? { ...account, status } : null,
      );
      await http().get('/v1/test/account').set(auth).expect(403);
      await http().get('/v1/test/permission').set(auth).expect(403);
      expect(roles.getPermissionScope).not.toHaveBeenCalled();
    },
  );

  it('loads the current role on every call and requires the named grant', async () => {
    await http().get('/v1/test/account').set(auth).expect(200);
    await http().get('/v1/test/permission').set(auth).expect(200);
    expect(roles.getPermissionScope).toHaveBeenCalledExactlyOnceWith(
      1,
      'refunds.complete',
    );
    users.findByAuth0Id.mockResolvedValue({
      ...account,
      roleId: 2,
      role: { id: 2, code: RoleCode.CUSTOMER },
    });
    roles.getPermissionScope.mockResolvedValue(null);
    await http()
      .get('/v1/test/permission')
      .set(auth)
      .set('X-Role-Id', '1')
      .expect(403);
    expect(roles.getPermissionScope).toHaveBeenLastCalledWith(
      2,
      'refunds.complete',
    );
    expect(users.findByAuth0Id.mock.calls).toEqual([
      [subject],
      [subject],
      [subject],
    ]);
    expect(jwt.verifyAccessToken).toHaveBeenCalledTimes(3);
  });

  it.each([
    null,
    PermissionScope.OWN,
    PermissionScope.WAREHOUSE,
    PermissionScope.ASSIGNED,
    PermissionScope.TEAM,
  ])(
    'denies absent and unhandled scopes even for a privileged local role (%s)',
    async (scope) => {
      roles.getPermissionScope.mockResolvedValue(scope);
      await http().get('/v1/test/permission').set(auth).expect(403);
    },
  );

  it('limits requests before JWT verification and ignores untrusted forwarding headers', async () => {
    await http()
      .get('/v1/test/rate')
      .set('X-Forwarded-For', '192.0.2.1')
      .expect(401);
    await http()
      .get('/v1/test/rate')
      .set('X-Forwarded-For', '192.0.2.2')
      .expect(401);
    expect(evalQuota.mock.calls).toHaveLength(2);
    expect(evalQuota.mock.calls[0][2]).toBe(evalQuota.mock.calls[1][2]);
    expect(jwt.verifyAccessToken).not.toHaveBeenCalled();

    evalQuota.mockResolvedValueOnce(1250);
    await http()
      .get('/v1/test/rate')
      .set(auth)
      .expect(429)
      .expect('Retry-After', '2');
    expect(jwt.verifyAccessToken).not.toHaveBeenCalled();

    evalQuota.mockResolvedValueOnce(0).mockResolvedValueOnce(1250);
    await http().get('/v1/test/rate').set(auth).expect(429);
    expect(jwt.verifyAccessToken).toHaveBeenCalledTimes(1);

    evalQuota.mockRejectedValueOnce(new Error('private Redis error'));
    await http()
      .get('/v1/test/rate')
      .set(auth)
      .expect(503, {
        error: {
          code: 'RATE_LIMIT_SERVICE_UNAVAILABLE',
          message: 'Request protection is temporarily unavailable',
          details: [],
        },
      });
  });

  it('enforces CORS, security headers, DTO validation, and body limits', async () => {
    await http()
      .get('/v1/health/live')
      .set('Origin', 'https://ui.fixture.example')
      .expect('Access-Control-Allow-Origin', 'https://ui.fixture.example')
      .expect('X-Content-Type-Options', 'nosniff')
      .expect('Content-Security-Policy', /default-src 'self'/);
    await http()
      .options('/v1/me')
      .set('Origin', 'https://ui.fixture.example')
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'Content-Type, X-CSRF-Token')
      .expect(204)
      .expect('Access-Control-Allow-Headers', /X-CSRF-Token/);
    const denied = await http()
      .get('/v1/health/live')
      .set('Origin', 'https://other.example');
    expect(denied.headers).not.toHaveProperty('access-control-allow-origin');
    expect(denied.headers).not.toHaveProperty(
      'access-control-allow-credentials',
    );
    const invalid = await http()
      .post('/v1/test/validate')
      .set(auth)
      .send({ name: 7, extra: true })
      .expect(400);
    expect(invalid.body).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([
          expect.objectContaining({ field: 'name' }),
          expect.objectContaining({ field: 'extra' }),
        ]),
      },
    });
    await http()
      .post('/v1/test/validate')
      .set(auth)
      .send({ name: 'good' })
      .expect(200, { name: 'good' });
    await http()
      .post('/v1/test/validate')
      .set(auth)
      .send({ name: 'a'.repeat(1500) })
      .expect(413);
  });

  it('preserves safe service codes and hides unexpected failure details', async () => {
    databaseQuery.mockRejectedValue(new Error('private database error'));
    await http()
      .get('/v1/health/ready')
      .expect(503, {
        error: {
          code: 'NOT_READY',
          message: 'Service is not ready',
          details: [],
        },
      });
    jwt.verifyAccessToken.mockRejectedValue(
      new BusinessException(
        'AUTHENTICATION_SERVICE_UNAVAILABLE',
        'private provider content',
        HttpStatus.SERVICE_UNAVAILABLE,
        [{ value: 'private' }],
      ),
    );
    await http()
      .get('/v1/test/identity')
      .set(auth)
      .expect(503, {
        error: {
          code: 'AUTHENTICATION_SERVICE_UNAVAILABLE',
          message: 'Authentication service is temporarily unavailable',
          details: [],
        },
      });
    jwt.verifyAccessToken.mockRejectedValue(
      new Error('private provider content'),
    );
    await http()
      .get('/v1/test/identity')
      .set(auth)
      .expect(500, {
        error: {
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
          details: [],
        },
      });
  });
});
