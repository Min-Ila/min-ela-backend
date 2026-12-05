import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Agent } from 'node:https';

export function localFrontendHttps({
  backendCertificate,
  frontendPfx,
  frontendPfxPassword,
}) {
  const ca = new X509Certificate(readFileSync(backendCertificate)).toString();
  const upstream = {
    target: 'https://127.0.0.1:3445',
    changeOrigin: false,
    secure: true,
    agent: new Agent({ ca, rejectUnauthorized: true }),
  };
  return {
    host: '127.0.0.1',
    port: 3444,
    strictPort: true,
    https: {
      pfx: readFileSync(frontendPfx),
      passphrase: frontendPfxPassword,
    },
    proxy: {
      '/v1': upstream,
      '/__local/identity': upstream,
    },
  };
}
