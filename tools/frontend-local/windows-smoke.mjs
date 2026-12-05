import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { request } from 'node:https';

const ca = new X509Certificate(await readFile(process.argv[2])).toString();
const port = process.argv[3] ?? '3443';
const portalPort = process.argv[4] ?? port;

function get(path) {
  return new Promise((resolve, reject) => {
    const req = request(
      `https://127.0.0.1:${port}${path}`,
      { ca, timeout: 5000, headers: { Host: `127.0.0.1:${portalPort}` } },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('HTTPS probe timed out')));
    req.on('error', reject);
    req.end();
  });
}

for (const [path, status] of [
  ['/v1/health/ready', 200],
  ['/v1/staff-auth/context', 200],
  ['/v1/staff-auth/session', 401],
  ['/v1/admin/audit-events', 401],
  ['/v1/admin/price-rates', 401],
  ['/v1/admin/staff', 401],
]) {
  const response = await get(path);
  assert.equal(response.statusCode, status, path);
  if (path === '/v1/staff-auth/context') {
    const flow = response.headers['set-cookie']?.find((cookie) =>
      cookie.startsWith('__Host-staff_flow='),
    );
    const attributes = flow?.split('; ').slice(1) ?? [];
    assert.ok(
      ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'].every((flag) =>
        attributes.includes(flag),
      ) && !attributes.some((attribute) => /^Domain=/i.test(attribute)),
      'Expected a secure, host-only Staff flow cookie',
    );
  }
  console.log(`GET ${path} ${status}`);
}
