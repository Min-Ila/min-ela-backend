import { createHash } from 'node:crypto';
import { Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';

import { clamAvSettings } from '../../../project/src/config/env.validation.js';
import { MAX_CATALOG_IMAGE_BYTES } from '../../../project/src/files/constants/catalog-image-policy.js';
import {
  CLAMAV_CATALOG_SCAN_POLICY,
  ClamAvCatalogImageScanner,
} from '../../../project/src/files/services/clamav-catalog-image-scanner.js';
import { validateCatalogImage } from '../../../project/src/files/validators/catalog-image-validation.js';

const enabled = process.env.RUN_PRIVATE_CLAMAV_INTEGRATION === 'true';
const mode = process.env.CLAMAV_TEST_MODE ?? 'ready';
if (
  enabled &&
  !['ready', 'unavailable', 'refresh', 'stream-limit'].includes(mode)
) {
  throw new Error('Unknown CLAMAV_TEST_MODE');
}

describe.skipIf(!enabled)('owner-approved disposable private clamd', () => {
  let settings: ReturnType<typeof clamAvSettings.parse>;
  let image: Buffer;

  beforeAll(async () => {
    settings = clamAvSettings.parse(process.env);
    if (
      !settings.CLAMAV_HOST ||
      settings.CLAMAV_SCAN_POLICY_VERSION !== CLAMAV_CATALOG_SCAN_POLICY
    ) {
      throw new Error(
        'Provide the approved disposable target and supported scan policy',
      );
    }
    image = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#245679' },
    })
      .png()
      .toBuffer();
    await validateCatalogImage(image, {
      mimeType: 'image/png',
      sizeBytes: image.length,
    });
  });

  it.skipIf(mode !== 'ready')(
    'streams a clean PNG and the harmless EICAR test data',
    async () => {
      const scanner = new ClamAvCatalogImageScanner(settings);
      await expect(scanner.scan(image)).resolves.toMatchObject({
        verdict: 'clean',
        evidence: {
          scanPolicyVersion: CLAMAV_CATALOG_SCAN_POLICY,
          scanPassedAt: expect.any(Date),
          checksum: createHash('sha256').update(image).digest('hex'),
          sizeBytes: image.length,
        },
      });
      // Standard 68-byte EICAR fixture. It is only transmitted as test data.
      const eicar = Buffer.from(
        String.raw`X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*`,
        'ascii',
      );
      expect(eicar).toHaveLength(68);
      await expect(scanner.scan(eicar)).resolves.toEqual({
        verdict: 'infected',
      });
    },
    125_000,
  );

  it.skipIf(mode !== 'ready')(
    'allows two admitted scans and rejects a third immediately',
    async () => {
      const scanner = new ClamAvCatalogImageScanner({
        ...settings,
        CLAMAV_MAX_CONCURRENT_SCANS: 2,
      });
      const [first, second, third] = await Promise.all([
        scanner.scan(image),
        scanner.scan(image),
        scanner.scan(image),
      ]);
      expect(first.verdict).toBe('clean');
      expect(second.verdict).toBe('clean');
      expect(third).toEqual({
        verdict: 'unavailable',
        reason: 'capacity_exhausted',
      });
    },
    65_000,
  );

  it.skipIf(mode !== 'ready')(
    'times out when the live reply is held at the client',
    async () => {
      const scanner = new ClamAvCatalogImageScanner(settings, () => {
        const socket = new Socket({ allowHalfOpen: true });
        socket.once('connect', () => socket.pause());
        return socket;
      });
      await expect(scanner.scan(image)).resolves.toEqual({
        verdict: 'unavailable',
        reason: 'timeout',
      });
    },
    65_000,
  );

  it.skipIf(mode !== 'ready')(
    'rejects more than 5 MiB before opening a socket',
    async () => {
      const scanner = new ClamAvCatalogImageScanner(settings, () => {
        throw new Error('Oversized input attempted to open a connection');
      });
      await expect(
        scanner.scan(Buffer.alloc(MAX_CATALOG_IMAGE_BYTES + 1)),
      ).resolves.toEqual({
        verdict: 'unavailable',
        reason: 'input_too_large',
      });
    },
  );

  it.skipIf(mode !== 'unavailable')(
    'returns unavailable when the disposable endpoint has been taken offline',
    async () => {
      await expect(
        new ClamAvCatalogImageScanner(settings).scan(image),
      ).resolves.toMatchObject({
        verdict: 'unavailable',
        reason: 'connection_failure',
      });
    },
    65_000,
  );

  it.skipIf(mode !== 'stream-limit')(
    'withholds a verdict on a daemon-side stream size limit',
    async () => {
      // The disposable daemon must use a StreamMaxLength below this fixture size.
      const scanner = new ClamAvCatalogImageScanner(settings);
      await expect(scanner.scan(image)).resolves.toMatchObject({
        verdict: 'clean',
      });
      const result = await scanner.scan(Buffer.alloc(512 * 1024));
      // An early daemon close can interrupt writes before its error is received.
      expect(result).toEqual({
        verdict: 'unavailable',
        reason: expect.stringMatching(
          /^(scan_failure|connection_failure|incomplete_result)$/,
        ),
      });
    },
    125_000,
  );

  it.skipIf(mode !== 'refresh')(
    'resumes clean scans after an owner-managed signature refresh',
    async () => {
      const scanner = new ClamAvCatalogImageScanner(settings);
      await expect(scanner.scan(image)).resolves.toEqual({
        verdict: 'unavailable',
        reason: 'stale_signatures',
      });
      const deadline = Date.now() + 120_000;
      while (Date.now() < deadline) {
        const result = await scanner.scan(image);
        if (result.verdict === 'clean') return;
        expect(result.verdict).toBe('unavailable');
        await delay(1_000);
      }
      throw new Error(
        'No clean result after the expected disposable signature refresh',
      );
    },
    250_000,
  );
});
