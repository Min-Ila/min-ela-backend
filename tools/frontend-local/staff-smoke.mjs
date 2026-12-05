import assert from 'node:assert/strict';
import { randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request } from 'node:https';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { generate } from 'otplib';

const [cert, stateDir] = process.argv.slice(2);
const ca = new X509Certificate(await readFile(cert)).toString();
const origin = `https://127.0.0.1:${process.env.LOCAL_FRONTEND_PORT ?? '3443'}`;
const cookies = new Map();
let csrf;

async function send(path, method = 'GET', body, options = {}) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const headers = {};
  const unsafe = method !== 'GET';
  if (unsafe) headers.Origin = origin;
  if (options.cookies !== false)
    headers.Cookie = [...cookies]
      .map(([key, value]) => `${key}=${value}`)
      .join('; ');
  if (unsafe && csrf && options.csrf !== false) headers['X-CSRF-Token'] = csrf;
  if (options.idempotent) headers['Idempotency-Key'] = randomUUID();
  const payload =
    body === undefined
      ? undefined
      : options.form
        ? new URLSearchParams(body).toString()
        : JSON.stringify(body);
  if (payload !== undefined) {
    headers['Content-Type'] = options.form
      ? 'application/x-www-form-urlencoded'
      : 'application/json';
    headers['Content-Length'] = Buffer.byteLength(payload);
  }
  const result = await new Promise((resolve, reject) => {
    const req = request(url, { ca, method, headers, timeout: 5000 }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('timeout', () => req.destroy(new Error('HTTPS timeout')));
    req.on('error', reject);
    req.end(payload);
  });
  for (const header of result.headers['set-cookie'] ?? []) {
    const [pair, ...attributes] = header.split('; ');
    const [name, value] = pair.split('=');
    if (name.startsWith('__Host-staff_')) {
      assert.ok(
        attributes.includes('Secure') &&
          attributes.includes('HttpOnly') &&
          attributes.includes('Path=/'),
      );
      assert.ok(!attributes.some((attribute) => /^domain=/i.test(attribute)));
    }
    if (value) cookies.set(name, value);
    else cookies.delete(name);
  }
  const json = result.headers['content-type']?.includes('application/json')
    ? JSON.parse(result.text)
    : undefined;
  if (json?.csrfToken) csrf = json.csrfToken;
  return { ...result, json };
}

async function expected(path, status, method, body, options) {
  const response = await send(path, method, body, options);
  assert.equal(
    response.status,
    status,
    `${method ?? 'GET'} ${new URL(path, origin).pathname}`,
  );
  return response;
}

async function providerForm(url, action, password, status) {
  const page = await expected(url, 200);
  const form = /name="form" value="([A-Za-z0-9_-]{43})"/.exec(page.text)?.[1];
  assert.ok(form, 'Expected one-time provider form');
  return expected(
    '/__local/identity/' + action,
    status,
    'POST',
    { form, password },
    { form: true },
  );
}

const context = '/v1/staff-auth/context';
const session = '/v1/staff-auth/session';
const totp = '/v1/staff-auth/totp/';
const onboard = '/v1/staff-onboarding/';
const catalog = '/v1/admin/packages';
const geography = '/v1/admin/governorates';
const password = randomBytes(24).toString('base64url');
const capture = async (name) =>
  JSON.parse(await readFile(join(stateDir, name), 'utf8'));

async function login(destination, checkPassword = false) {
  let start = await expected('/v1/staff-auth/login', 200, 'POST', {
    destination,
  });
  if (checkPassword) {
    await providerForm(
      start.json.url,
      'login',
      'incorrect-disposable-password',
      401,
    );
    start = await expected('/v1/staff-auth/login', 200, 'POST', {
      destination,
    });
  }
  const redirect = await providerForm(start.json.url, 'login', password, 303);
  const callback = await expected(redirect.headers.location, 303);
  assert.ok(
    !callback.headers.location.endsWith('/sign-in/error'),
    'OIDC authentication must succeed',
  );
}

await expected('/v1/health/ready', 200);
await expected(session, 401);
await expected(catalog, 401);
await expected(geography, 401);
await expected('/v1/admin/price-rates', 401);
await expected(context, 200);
const { token } = await capture('bootstrap.json');
await expected(onboard + 'accept', 200, 'POST', { token });
const setup = await expected(onboard + 'password', 200, 'POST');
await providerForm(setup.json.url, 'reset', password, 200);
await login('ONBOARDING');
await expected(context, 200);
await expected(onboard + 'email/proof', 200, 'POST', { action: 'SEND' });
await expected(onboard + 'email/proof', 200, 'POST', {
  action: 'VERIFY',
  code: (await capture('email-proof.json')).code,
});
await expected(onboard + 'phone/send-otp', 200, 'POST');
await expected(onboard + 'phone/verify-otp', 200, 'POST', {
  code: (await capture('phone-proof.json')).code,
});
const enrollment = (await expected(totp + 'enrollment', 200, 'POST')).json;
const secret = new URL(enrollment.setupUri).searchParams.get('secret');
const enrollmentEpoch = (Math.floor(Date.now() / 30_000) - 1) * 30;
await expected(totp + 'enrollment/confirm', 200, 'POST', {
  challengeId: enrollment.challengeId,
  code: await generate({ secret, epoch: enrollmentEpoch }),
});
await expected(
  onboard + 'activate',
  201,
  'POST',
  { firstName: 'Local', lastName: 'Admin' },
  { idempotent: true },
);
await delay(1200);
cookies.clear();
await expected(context, 200);
await login('HOME', true);
await expected(context, 200);
await expected(catalog, 403);
const challenge = (await expected(totp + 'challenge', 200, 'POST')).json;
await expected(totp + 'verify', 200, 'POST', {
  challengeId: challenge.challengeId,
  code: await generate({ secret, epoch: Math.floor(Date.now() / 30_000) * 30 }),
});
await expected(session, 200);
await expected(catalog, 200);
await expected(geography, 200);
for (const path of [
  '/v1/admin/staff',
  '/v1/admin/audit-events',
  '/v1/admin/roles',
  '/v1/admin/permissions',
  '/v1/admin/warehouses',
  '/v1/admin/price-rates',
  '/v1/admin/tax-rates',
]) {
  await expected(path, 200);
}
await expected(session, 403, 'DELETE', undefined, { csrf: false });
await expected(session, 204, 'DELETE');
await expected(session, 401);
await expected(catalog, 401);
console.log(
  'Verified local bootstrap and MFA, session, authenticated Admin and Pricing reads, unauthorized denial, CSRF, and logout.',
);
