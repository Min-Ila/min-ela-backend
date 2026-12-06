// Adapted from test/support/staff-browser-fixtures.ts. The application still
// verifies the fixture's OIDC evidence and admits sessions through its own MFA.
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import express from 'express';
import { ManagementError } from 'auth0';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';

import { StaffAuth0Management } from '../../dist/auth0/staff-auth0-management.js';
import { StaffAuth0Oidc } from '../../dist/auth0/staff-auth0-oidc.js';

const domain = 'identity.frontend-local.invalid';
const issuer = `https://${domain}/`;
const clientId = 'frontend-local-staff';
const connection = 'frontend-local-password';
const email = 'frontend-admin@example.test';
const phone = '+963941234890';
const route = '/__local/identity';
const opaque = /^[A-Za-z0-9_-]{43}$/;
const randomToken = () => randomBytes(32).toString('base64url');

export async function createStaffFixture(directory, origin, repository) {
  const repo = realpathSync(repository);
  const outsideRepo = (path) => {
    const fromRepo = relative(repo, path);
    if (
      !fromRepo ||
      (!isAbsolute(fromRepo) && !/^\.\.(?:[\\/]|$)/.test(fromRepo))
    )
      throw new Error('Staff fixture state must be outside the repository');
  };
  const requested = resolve(directory);
  outsideRepo(requested);
  outsideRepo(
    join(
      realpathSync(resolve(requested, '..')),
      relative(resolve(requested, '..'), requested),
    ),
  );
  mkdirSync(requested, { mode: 0o700, recursive: true });
  const stateDir = realpathSync(requested);
  outsideRepo(stateDir);
  const path = join(stateDir, 'identity.json');
  if (!existsSync(path))
    writeFileSync(path, JSON.stringify({ key: randomToken(), users: {} }), {
      mode: 0o600,
      flag: 'wx',
    });
  const state = JSON.parse(readFileSync(path, 'utf8'));
  const write = (name, value) => {
    const temporary = join(stateDir, `${randomUUID()}.tmp`);
    writeFileSync(temporary, JSON.stringify(value), {
      mode: 0o600,
      flag: 'wx',
    });
    renameSync(temporary, join(stateDir, name));
  };
  const derive = (label) =>
    createHmac('sha256', Buffer.from(state.key, 'base64url'))
      .update(label)
      .digest();
  const bootstrapSecret = derive('bootstrap-token').toString('base64url');
  const digest = (secret) =>
    createHmac('sha256', derive('bootstrap-verifier')).update(secret).digest();
  const tickets = new Map(),
    codes = new Map(),
    forms = new Map();
  const put = (map, entry, ttl = 120_000) => {
    const now = Date.now();
    for (const [key, value] of map) if (value.expires <= now) map.delete(key);
    if (map.size >= 100)
      throw new Error('Local identity request limit reached');
    const key = randomToken();
    map.set(key, { ...entry, expires: now + ttl });
    return key;
  };
  const read = (map, key, consume = false) => {
    if (typeof key !== 'string' || !opaque.test(key)) return;
    const value = map.get(key);
    if (consume) map.delete(key);
    if (value?.expires > Date.now()) return value;
  };
  const management = new StaffAuth0Management(
    {
      domain,
      managementClientId: 'frontend-local-staff-management',
      managementClientSecret: randomToken(),
      staffClientId: clientId,
      staffConnection: connection,
    },
    {
      users: {
        async get(subject) {
          const user = state.users[subject];
          if (!user) throw new ManagementError({ statusCode: 404 });
          return {
            user_id: subject,
            email: user.email,
            blocked: false,
            app_metadata: user.app_metadata,
            identities: [
              { provider: 'auth0', user_id: user.user_id, connection },
            ],
          };
        },
        async create({
          email: address,
          user_id,
          app_metadata,
          connection: target,
        }) {
          if (target !== connection || address !== email)
            throw new Error('Unexpected fixture identity');
          state.users[`auth0|${user_id}`] = {
            email: address,
            user_id,
            app_metadata,
          };
          write('identity.json', state);
        },
      },
      tickets: {
        async changePassword({
          user_id,
          client_id,
          ttl_sec,
          mark_email_as_verified,
        }) {
          if (
            client_id !== clientId ||
            mark_email_as_verified ||
            !state.users[user_id]
          )
            throw new Error('Invalid ticket request');
          return {
            ticket:
              issuer +
              'lo/reset?ticket=' +
              put(tickets, { subject: user_id }, ttl_sec * 1000),
          };
        },
      },
    },
  );
  const settings = {
    issuer,
    clientId,
    connection,
    callbackUri: origin + '/v1/staff-auth/callback',
    claimNamespace: issuer + 'claims',
    clientSecret: randomToken(),
    clockSkewSeconds: 2,
  };
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const oidc = new StaffAuth0Oidc(
    settings,
    createLocalJWKSet({
      keys: [{ ...(await exportJWK(publicKey)), kid: 'frontend-local' }],
    }),
    async (input, init) => {
      const body = init?.body;
      const invalid = () =>
        Response.json({ error: 'invalid_grant' }, { status: 400 });
      if (
        String(input) !== issuer + 'oauth/token' ||
        !(body instanceof URLSearchParams) ||
        body.get('grant_type') !== 'authorization_code' ||
        body.get('client_id') !== clientId ||
        body.get('client_secret') !== settings.clientSecret ||
        body.get('redirect_uri') !== settings.callbackUri
      )
        return invalid();
      const code = read(codes, body.get('code'), true);
      if (
        !code ||
        createHash('sha256')
          .update(body.get('code_verifier') ?? '')
          .digest('base64url') !== code.challenge
      )
        return invalid();
      const now = Math.floor(Date.now() / 1000);
      return Response.json({
        id_token: await new SignJWT({
          nonce: code.nonce,
          auth_time: now,
          [settings.claimNamespace + '/connection']: connection,
          [settings.claimNamespace + '/recent-authentication']: {
            method: 'pwd',
            authenticatedAt: now,
            connection,
          },
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'frontend-local' })
          .setIssuer(issuer)
          .setAudience(clientId)
          .setSubject(code.subject)
          .setIssuedAt(now)
          .setExpirationTime(now + 120)
          .sign(privateKey),
      });
    },
  );
  const browserUrl = (value) => {
    const url = new URL(value);
    return origin + route + url.pathname + url.search;
  };
  const interactive = {
    settings,
    oidc: {
      authorizationUrl: (attempt) => browserUrl(oidc.authorizationUrl(attempt)),
      complete: oidc.complete.bind(oidc),
    },
    management: {
      readEligible: management.readEligible.bind(management),
      passwordTicket: async (...args) =>
        browserUrl(await management.passwordTicket(...args)),
    },
  };

  const router = express.Router();
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    if (
      !req.secure ||
      req.get('host') !== new URL(origin).host ||
      (req.method === 'POST' && req.get('origin') !== origin)
    )
      return res.sendStatus(403);
    next();
  });
  const form = (res, title, action, field, entry) => {
    const token = put(forms, { action, ...entry });
    // Keep the browser's POST Origin without forwarding the ticket URL.
    res
      .set('Referrer-Policy', 'strict-origin')
      .type('html')
      .send(
        `<!doctype html><meta charset="utf-8"><title>${title}</title><h1>${title}</h1><form action="${route}/${action}" method="post"><input type="hidden" name="form" value="${token}"><label>${field} <input type="password" name="password" required minlength="12" maxlength="128"></label><button>Continue</button></form>`,
      );
  };
  router.get('/lo/reset', (req, res) => {
    if (!read(tickets, req.query.ticket)) return res.sendStatus(401);
    form(res, 'Set local Staff password', 'reset', 'New password', {
      ticket: req.query.ticket,
    });
  });
  router.get('/authorize', (req, res) => {
    const q = req.query;
    const expected = {
      response_type: 'code',
      response_mode: 'query',
      client_id: clientId,
      connection,
      redirect_uri: settings.callbackUri,
      scope: 'openid',
      prompt: 'login',
      max_age: '0',
      code_challenge_method: 'S256',
    };
    if (
      Object.entries(expected).some(([name, value]) => q[name] !== value) ||
      [q.state, q.nonce, q.code_challenge].some(
        (value) => typeof value !== 'string' || !opaque.test(value),
      )
    )
      return res.sendStatus(400);
    form(res, 'Sign in as the disposable local Admin', 'login', 'Password', {
      state: q.state,
      nonce: q.nonce,
      challenge: q.code_challenge,
    });
  });
  router.post(
    ['/reset', '/login'],
    express.urlencoded({ extended: false, limit: '2kb' }),
    (req, res) => {
      const input = read(forms, req.body?.form, true);
      const password = req.body?.password;
      if (
        !input ||
        '/' + input.action !== req.path ||
        typeof password !== 'string' ||
        password.length < 12 ||
        password.length > 128
      )
        return res.sendStatus(401);
      if (input.action === 'reset') {
        const ticket = read(tickets, input.ticket, true);
        if (!ticket) return res.sendStatus(401);
        const user = state.users[ticket.subject];
        user.salt = randomToken();
        user.passwordHash = scryptSync(password, user.salt, 32).toString('hex');
        write('identity.json', state);
        return res
          .type('text')
          .send(
            'Local password set. Return to your frontend and start Staff sign-in.',
          );
      }
      const [subject, user] =
        Object.entries(state.users).find(
          ([, u]) => u.email === email && u.passwordHash,
        ) ?? [];
      if (
        !user ||
        !timingSafeEqual(
          scryptSync(password, user.salt, 32),
          Buffer.from(user.passwordHash, 'hex'),
        )
      )
        return res.sendStatus(401);
      const callback = new URL(settings.callbackUri);
      callback.search = new URLSearchParams({
        state: input.state,
        code: put(codes, { ...input, subject }),
      });
      res.redirect(303, callback.href);
    },
  );

  let approval;
  return {
    router,
    route,
    interactive,
    management,
    mfaKeys: {
      current: () => ({ version: 1, key: derive('mfa') }),
      find: (v) => (v === 1 ? derive('mfa') : undefined),
    },
    authority: {
      async verify(candidate) {
        return approval && candidate === approval ? approval : null;
      },
    },
    verifier: {
      verify(row, token) {
        const [id, generation, secret, extra] = token.split('.');
        return (
          !extra &&
          row.id === id &&
          row.generation === generation &&
          row.verifierKeyVersion === 1 &&
          row.verifierDigest?.length === 32 &&
          typeof secret === 'string' &&
          timingSafeEqual(row.verifierDigest, digest(secret))
        );
      },
    },
    async bootstrap(service, worker) {
      approval = {
        operatorRef: 'frontend-local:bootstrap',
        operationId: randomUUID(),
        email,
        phone,
        verifierDigest: digest(bootstrapSecret),
        keyVersion: 1,
        expiresAt: new Date(Date.now() + 300_000),
      };
      try {
        const row = await service.reserve(approval);
        await worker.runBatch();
        if (
          !Object.values(state.users).some(
            (u) => u.app_metadata.min_ila_staff_onboarding === row.id,
          )
        )
          throw new Error('Local bootstrap provisioning is incomplete');
        write('bootstrap.json', {
          email,
          token: `${row.id}.${row.generation}.${bootstrapSecret}`,
        });
      } finally {
        approval = undefined;
      }
    },
    smtp: {
      settings: {
        portalOrigin: origin,
        from: 'frontend-local@example.test',
        host: 'smtp.frontend-local.invalid',
        port: 465,
        mode: 'IMPLICIT_TLS',
        user: 'frontend-local',
        password: randomToken(),
      },
      async send(message) {
        const code = message.text.match(/\b\d{6}\b/)?.[0];
        if (message.to !== email || !code) return { accepted: [] };
        write('email-proof.json', { code });
        return { accepted: [message.to] };
      },
    },
    sms: {
      async sendOtp(target, code) {
        if (target !== phone)
          throw new Error('Unexpected fixture SMS recipient');
        write('phone-proof.json', { code });
        return { messageId: 'frontend-local' };
      },
    },
  };
}
