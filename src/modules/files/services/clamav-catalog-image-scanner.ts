import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { types } from 'node:util';

import { clamAvSettings } from '../../../config/env.validation.js';
import { MAX_CATALOG_IMAGE_BYTES } from '../constants/catalog-image-policy.js';
import type {
  CatalogImageScanner,
  CatalogImageScanResult,
} from './catalog-image-scanner.js';
import { ClamdFailure, ClamdTransport } from './clamav-transport.js';
import type { ClamdSocketFactory } from './clamav-transport.js';

export const CLAMAV_CATALOG_SCAN_POLICY = 'clamav-catalog-v1';

const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const versionReply =
  /^ClamAV [0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\/([1-9][0-9]{0,9})\/(Sun|Mon|Tue|Wed|Thu|Fri|Sat) ([A-Z][a-z]{2}) ( [1-9]|[12][0-9]|3[01]) ([01][0-9]|2[0-3]):([0-5][0-9]):([0-5][0-9]) (20[0-9]{2})$/;

function signatureTime(record: string): number {
  const match = versionReply.exec(record);
  if (!match) throw new ClamdFailure('invalid_protocol_response');
  const [, revision, weekday, month, day, hour, minute, second, year] = match;
  const monthIndex = months.indexOf(month);
  // clamd's ctime has no zone. The private daemon must run with TZ=UTC.
  const time = Date.UTC(+year, monthIndex, +day, +hour, +minute, +second);
  const date = new Date(time);
  if (
    Number(revision) > 0xffffffff ||
    monthIndex < 0 ||
    date.getUTCDate() !== Number(day) ||
    !date.toUTCString().startsWith(weekday)
  ) {
    throw new ClamdFailure('invalid_protocol_response');
  }
  return time;
}

function assertFresh(
  signaturesAt: number,
  now: number,
  maxAgeMs: number,
): void {
  if (signaturesAt > now || now - signaturesAt > maxAgeMs) {
    throw new ClamdFailure('stale_signatures');
  }
}

export class ClamAvCatalogImageScanner implements CatalogImageScanner {
  private readonly settings;
  private active = 0;

  constructor(
    settings: unknown,
    private readonly createSocket?: ClamdSocketFactory,
  ) {
    this.settings = clamAvSettings.safeParse(settings);
  }

  async scan(buffer: Buffer): Promise<CatalogImageScanResult> {
    if (!this.settings.success) {
      return { verdict: 'unavailable', reason: 'configuration_unavailable' };
    }
    const {
      CLAMAV_HOST: host,
      CLAMAV_PORT: port = 3310,
      CLAMAV_SCAN_TIMEOUT_MS: timeoutMs,
      CLAMAV_MAX_CONCURRENT_SCANS: concurrency = 2,
      CLAMAV_MAX_SIGNATURE_AGE_SECONDS: maxAgeSeconds,
      CLAMAV_SCAN_POLICY_VERSION: policyVersion,
    } = this.settings.data;
    if (
      !host ||
      timeoutMs === undefined ||
      maxAgeSeconds === undefined ||
      !policyVersion
    ) {
      return { verdict: 'unavailable', reason: 'configuration_unavailable' };
    }
    if (policyVersion !== CLAMAV_CATALOG_SCAN_POLICY) {
      return { verdict: 'unavailable', reason: 'unsupported_policy' };
    }
    if (
      !types.isUint8Array(buffer) ||
      !Buffer.isBuffer(buffer) ||
      buffer.length === 0 ||
      types.isSharedArrayBuffer(buffer.buffer)
    ) {
      return { verdict: 'unavailable', reason: 'invalid_input' };
    }
    if (buffer.length > MAX_CATALOG_IMAGE_BYTES) {
      return { verdict: 'unavailable', reason: 'input_too_large' };
    }
    if (this.active >= concurrency) {
      return { verdict: 'unavailable', reason: 'capacity_exhausted' };
    }

    this.active++;
    const abort = new AbortController();
    const deadline = performance.now() + timeoutMs;
    const timer = setTimeout(() => abort.abort(), timeoutMs);

    const checkDeadline = () => {
      if (abort.signal.aborted || performance.now() >= deadline) {
        throw new ClamdFailure('timeout');
      }
    };

    try {
      // Snapshot before yielding so the digest and the stream use the same bytes.
      const original = Buffer.from(buffer);
      const checksum = createHash('sha256').update(original).digest('hex');
      const transport = new ClamdTransport(port, this.createSocket);
      const exchange = async (endpoint: string, payload?: Buffer) => {
        checkDeadline();
        const reply = await transport.exchange(endpoint, abort.signal, payload);
        checkDeadline();
        if (
          reply.record.endsWith(' ERROR') ||
          reply.record === 'COMMAND UNAVAILABLE' ||
          reply.record === 'UNKNOWN COMMAND'
        ) {
          throw new ClamdFailure('scan_failure');
        }
        if (
          !reply.completeRequest ||
          reply.payloadBytes !== (payload?.length ?? 0)
        ) {
          throw new ClamdFailure('incomplete_result');
        }
        return reply;
      };

      const before = await exchange(host);
      const checkedAt = Date.now();
      const maxAgeMs = maxAgeSeconds * 1_000;
      assertFresh(signatureTime(before.record), checkedAt, maxAgeMs);

      // Pin the connected address across this request's three TCP connections.
      const scan = await exchange(before.peer, original);
      const detection =
        /^stream: ([A-Za-z0-9][A-Za-z0-9._-]{0,254}) FOUND$/.exec(scan.record);
      if (detection) {
        if (
          detection[1].toLowerCase().startsWith('heuristics.limits.exceeded')
        ) {
          throw new ClamdFailure('scan_failure');
        }
        return { verdict: 'infected' };
      }
      if (scan.record !== 'stream: OK') {
        throw new ClamdFailure('invalid_protocol_response');
      }

      const after = await exchange(before.peer);
      const scanPassedAt = new Date();
      assertFresh(
        signatureTime(after.record),
        scanPassedAt.getTime(),
        maxAgeMs,
      );
      if (
        after.record !== before.record ||
        scanPassedAt.getTime() < checkedAt
      ) {
        throw new ClamdFailure('signature_metadata_changed');
      }
      checkDeadline();
      return {
        verdict: 'clean',
        evidence: {
          scanPolicyVersion: policyVersion,
          scanPassedAt,
          checksum,
          sizeBytes: scan.payloadBytes,
        },
      };
    } catch (error) {
      return {
        verdict: 'unavailable',
        reason: error instanceof ClamdFailure ? error.reason : 'scan_failure',
      };
    } finally {
      clearTimeout(timer);
      this.active--;
    }
  }
}
