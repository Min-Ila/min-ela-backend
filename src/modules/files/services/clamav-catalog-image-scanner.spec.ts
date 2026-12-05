import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns';
import { once } from 'node:events';
import { createServer, Socket } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_CATALOG_IMAGE_BYTES } from '../constants/catalog-image-policy.js';
import {
  CLAMAV_CATALOG_SCAN_POLICY,
  ClamAvCatalogImageScanner,
} from './clamav-catalog-image-scanner.js';

const now = new Date('2026-12-04T12:00:00.000Z');
const version = 'ClamAV 1.5.5/30000/Thu Dec  3 12:00:00 2026\0';
const settings = {
  CLAMAV_HOST: 'clamd.test.invalid',
  CLAMAV_SCAN_TIMEOUT_MS: 15_000,
  CLAMAV_MAX_SIGNATURE_AGE_SECONDS: 172_800,
  CLAMAV_SCAN_POLICY_VERSION: CLAMAV_CATALOG_SCAN_POLICY,
};
const input = Buffer.from([0, 255, 1, 0, 13, 10]);
const unavailable = (reason: string) => ({ verdict: 'unavailable', reason });

interface Script {
  connect?: 'refuse' | 'stall';
  blockWriteAt?: number;
  holdCallbacks?: boolean;
  fragments?: readonly (string | Buffer)[];
  keepOpen?: boolean;
}

function sockets(...scripts: Script[]) {
  const opened: ReturnType<typeof scriptedSocket>[] = [];
  const factory = vi.fn(() => {
    const script = scripts[opened.length];
    if (!script) throw new Error('Unexpected connection');
    const fixture = scriptedSocket(script);
    opened.push(fixture);
    return fixture.socket;
  });
  return { factory, opened };
}

function scriptedSocket(script: Script) {
  // Drive the socket events directly to make the failure and drain races deterministic.
  const socket = new Socket();
  vi.spyOn(socket, 'resume').mockReturnValue(socket);
  const builtInListeners = socket
    .eventNames()
    .map((event) => [event, socket.listeners(event)]);
  const writes: Buffer[] = [];
  const callbacks: Array<() => void> = [];
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1' });
  const connect = vi.spyOn(socket, 'connect').mockImplementation(() => {
    queueMicrotask(() => {
      if (script.connect === 'refuse')
        socket.emit('error', new Error('ECONNREFUSED'));
      else if (!script.connect) socket.emit('connect');
    });
    return socket;
  });
  const setTimeoutSpy = vi
    .spyOn(socket, 'setTimeout')
    .mockImplementation((ms) => {
      clearTimeout(idleTimer);
      if (ms > 0) idleTimer = setTimeout(() => socket.emit('timeout'), ms);
      return socket;
    });
  const destroy = vi.spyOn(socket, 'destroy');
  function reply(fragments: readonly (string | Buffer)[], keepOpen = false) {
    for (const part of fragments) socket.emit('data', Buffer.from(part));
    if (!keepOpen) socket.emit('end');
  }
  vi.spyOn(socket, 'write').mockImplementation((data, callback) => {
    const bytes = Buffer.from(data as Buffer);
    writes.push(bytes);
    if (typeof callback === 'function') {
      if (script.holdCallbacks) callbacks.push(callback);
      else queueMicrotask(callback);
    }
    if (
      (bytes.length === 4 || bytes.equals(Buffer.from('zVERSION\0'))) &&
      script.fragments
    ) {
      queueMicrotask(() => reply(script.fragments!, script.keepOpen));
    }
    return writes.length !== script.blockWriteAt;
  });
  return {
    socket,
    builtInListeners,
    writes,
    callbacks,
    connect,
    setTimeoutSpy,
    destroy,
    reply,
  };
}

function cleanScripts(response = 'stream: OK\0') {
  return [
    { fragments: [version] },
    { fragments: [response] },
    { fragments: [version] },
  ];
}

function pinClock() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ClamAvCatalogImageScanner', () => {
  it('uses the configured name once, frames original bytes and returns exact evidence', async () => {
    pinClock();
    const fixture = sockets(
      { fragments: [version.slice(0, 8), version.slice(8)] },
      { fragments: ['st', 'ream: ', 'O', 'K', '\0'] },
      { fragments: [version] },
    );
    const scanner = new ClamAvCatalogImageScanner(settings, fixture.factory);
    const mutable = Buffer.from(input);
    const result = scanner.scan(mutable);
    mutable.fill(70);

    await expect(result).resolves.toEqual({
      verdict: 'clean',
      evidence: {
        scanPolicyVersion: CLAMAV_CATALOG_SCAN_POLICY,
        scanPassedAt: now,
        checksum: createHash('sha256').update(input).digest('hex'),
        sizeBytes: input.length,
      },
    });
    expect(fixture.opened[0].connect).toHaveBeenCalledWith({
      host: settings.CLAMAV_HOST,
      port: 3310,
      autoSelectFamily: false,
      lookup: expect.any(Function),
    });
    for (const entry of fixture.opened.slice(1)) {
      expect(entry.connect).toHaveBeenCalledWith({
        host: '127.0.0.1',
        port: 3310,
      });
    }
    expect(fixture.opened[0].writes).toEqual([Buffer.from('zVERSION\0')]);
    expect(fixture.opened[2].writes).toEqual([Buffer.from('zVERSION\0')]);
    expect(fixture.opened[1].writes).toEqual([
      Buffer.from('zINSTREAM\0'),
      Buffer.concat([Buffer.from([0, 0, 0, input.length]), input]),
      Buffer.alloc(4),
    ]);
  });

  it('streams and hashes exactly 5 MiB in ordered network-length frames', async () => {
    pinClock();
    const fixture = sockets(...cleanScripts());
    const scanner = new ClamAvCatalogImageScanner(settings, fixture.factory);
    const max = Buffer.alloc(MAX_CATALOG_IMAGE_BYTES);
    for (let index = 0; index < max.length; index += 4)
      max.writeUInt32BE(index, index);

    const framesPromise = scanner.scan(max);
    await expect(framesPromise).resolves.toMatchObject({
      verdict: 'clean',
      evidence: {
        sizeBytes: max.length,
        checksum: createHash('sha256').update(max).digest('hex'),
      },
    });
    const frames = fixture.opened[1].writes;
    expect(frames.at(-1)).toEqual(Buffer.alloc(4));
    let offset = 0;
    for (const frame of frames.slice(1, -1)) {
      const length = frame.readUInt32BE();
      expect(length).toBe(32_768);
      expect(
        frame.subarray(4).equals(max.subarray(offset, offset + length)),
      ).toBe(true);
      offset += length;
    }
    expect(offset).toBe(max.length);
  });

  it.each([
    ['empty', Buffer.alloc(0), 'invalid_input'],
    ['typed array', Uint8Array.of(1), 'invalid_input'],
    ['invalid object', Object.create(Buffer.prototype), 'invalid_input'],
    [
      'shared backing memory',
      Buffer.from(new SharedArrayBuffer(1)),
      'invalid_input',
    ],
    [
      'one byte over maximum',
      Buffer.alloc(MAX_CATALOG_IMAGE_BYTES + 1),
      'input_too_large',
    ],
  ])('rejects %s before connecting', async (_label, data, reason) => {
    const { factory } = sockets();
    const scanner = new ClamAvCatalogImageScanner(settings, factory);
    await expect(scanner.scan(data as Buffer)).resolves.toEqual(
      unavailable(reason),
    );
    expect(factory).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', {}, 'configuration_unavailable'],
    ['partial', { CLAMAV_HOST: 'clamd' }, 'configuration_unavailable'],
    [
      'URL',
      { ...settings, CLAMAV_HOST: 'http://clamd:3310' },
      'configuration_unavailable',
    ],
    [
      'unsupported policy',
      { ...settings, CLAMAV_SCAN_POLICY_VERSION: 'future-v2' },
      'unsupported_policy',
    ],
  ])('opens no socket for %s configuration', async (_label, config, reason) => {
    const { factory } = sockets();
    await expect(
      new ClamAvCatalogImageScanner(config, factory).scan(input),
    ).resolves.toEqual(unavailable(reason));
    expect(factory).not.toHaveBeenCalled();
  });

  it('returns confirmed detection without exposing its signature', async () => {
    pinClock();
    const { factory } = sockets(
      { fragments: [version] },
      { fragments: ['stream: Win.Test.EICAR_HDB-1 FOUND\0'] },
    );
    await expect(
      new ClamAvCatalogImageScanner(settings, factory).scan(input),
    ).resolves.toEqual({ verdict: 'infected' });
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'clean-looking substring',
      ['prefix stream: OK\0'],
      'invalid_protocol_response',
    ],
    ['trailing whitespace', ['stream: OK \0'], 'invalid_protocol_response'],
    ['partial result', ['stream: O'], 'incomplete_result'],
    ['missing terminator', ['stream: OK'], 'incomplete_result'],
    [
      'coalesced records',
      ['stream: OK\0stream: OK\0'],
      'invalid_protocol_response',
    ],
    [
      'trailing fragment',
      ['stream: OK\0', 'tail'],
      'invalid_protocol_response',
    ],
    ['scanner error', ['stream: scanner failure ERROR\0'], 'scan_failure'],
    [
      'stream limit error',
      ['INSTREAM size limit exceeded. ERROR\0'],
      'scan_failure',
    ],
    [
      'scan limit alert',
      ['stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND\0'],
      'scan_failure',
    ],
    ['no reply', [], 'incomplete_result'],
    ['oversized reply', [Buffer.alloc(1025, 65)], 'response_limit_exceeded'],
    ['non-ASCII reply', [Buffer.from([255, 0])], 'invalid_protocol_response'],
    [
      'newline before terminator',
      ['stream: OK\n\0'],
      'invalid_protocol_response',
    ],
  ])('rejects %s as unavailable', async (_label, fragments, reason) => {
    pinClock();
    const { factory } = sockets({ fragments: [version] }, { fragments });
    await expect(
      new ClamAvCatalogImageScanner(settings, factory).scan(input),
    ).resolves.toEqual(unavailable(reason));
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'stale',
      'ClamAV 1.5.5/30000/Tue Dec  1 11:00:00 2026\0',
      'stale_signatures',
    ],
    ['missing', 'ClamAV 1.5.5\0', 'invalid_protocol_response'],
    [
      'invalid calendar date',
      'ClamAV 1.5.5/30000/Thu Feb 30 12:00:00 2026\0',
      'invalid_protocol_response',
    ],
    [
      'mismatched weekday',
      'ClamAV 1.5.5/30000/Tue Dec  3 12:00:00 2026\0',
      'invalid_protocol_response',
    ],
    [
      'future',
      'ClamAV 1.5.5/30000/Fri Dec  4 12:00:01 2026\0',
      'stale_signatures',
    ],
    ['unavailable', 'COMMAND UNAVAILABLE\0', 'scan_failure'],
  ])(
    'withholds a scan for %s signature metadata',
    async (_label, record, reason) => {
      pinClock();
      const { factory } = sockets({ fragments: [record] });
      await expect(
        new ClamAvCatalogImageScanner(settings, factory).scan(input),
      ).resolves.toEqual(unavailable(reason));
      expect(factory).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      'database revision changes',
      version.replace('30000', '30001'),
      'signature_metadata_changed',
    ],
    [
      'engine version changes',
      version.replace('1.5.5', '1.5.6'),
      'signature_metadata_changed',
    ],
    ['scanner stops replying', '', 'incomplete_result'],
    ['post-scan VERSION errors', 'COMMAND UNAVAILABLE\0', 'scan_failure'],
  ])(
    'withholds evidence when %s after scanning',
    async (_label, record, reason) => {
      pinClock();
      const { factory } = sockets(
        { fragments: [version] },
        { fragments: ['stream: OK\0'] },
        { fragments: record ? [record] : [] },
      );
      await expect(
        new ClamAvCatalogImageScanner(settings, factory).scan(input),
      ).resolves.toEqual(unavailable(reason));
    },
  );

  it('accepts an exact freshness boundary and rejects signatures aging out during the scan', async () => {
    pinClock();
    const agedVersion = version.replace('Thu Dec  3', 'Wed Dec  2');
    const { factory, opened } = sockets(
      { fragments: [agedVersion] },
      { fragments: ['stream: OK\0'] },
      { fragments: [agedVersion] },
      { fragments: [agedVersion] },
      { fragments: ['stream: OK\0'] },
      {},
    );
    const scanner = new ClamAvCatalogImageScanner(settings, factory);
    await expect(scanner.scan(input)).resolves.toMatchObject({
      verdict: 'clean',
    });
    const expired = scanner.scan(input);
    await new Promise(setImmediate);
    vi.setSystemTime(now.getTime() + 1);
    opened[5].reply([agedVersion]);
    await expect(expired).resolves.toEqual(unavailable('stale_signatures'));
  });

  it('waits for drain and refuses a clean reply for a partial request', async () => {
    pinClock();
    const fixture = sockets(
      { fragments: [version] },
      { blockWriteAt: 2 },
      { fragments: [version] },
      { fragments: [version] },
      { blockWriteAt: 2 },
    );
    const scanner = new ClamAvCatalogImageScanner(settings, fixture.factory);
    const first = scanner.scan(input);
    await new Promise(setImmediate);
    const scan = fixture.opened[1];
    expect(scan.writes).toHaveLength(2);
    scan.socket.emit('drain');
    expect(scan.writes.at(-1)).toEqual(Buffer.alloc(4));
    scan.reply(['stream: OK\0']);
    await expect(first).resolves.toMatchObject({ verdict: 'clean' });

    const partial = scanner.scan(input);
    await new Promise(setImmediate);
    fixture.opened[4].reply(['stream: OK\0']);
    await expect(partial).resolves.toEqual(unavailable('incomplete_result'));
  });

  it('waits for pending write completions even when the full reply arrives first', async () => {
    pinClock();
    const fixture = sockets(
      { fragments: [version] },
      { holdCallbacks: true, fragments: ['stream: OK\0'] },
      { fragments: [version] },
    );
    const pending = new ClamAvCatalogImageScanner(
      settings,
      fixture.factory,
    ).scan(input);
    await new Promise(setImmediate);
    expect(fixture.factory).toHaveBeenCalledTimes(2);
    fixture.opened[1].callbacks.forEach((complete) => complete());
    await expect(pending).resolves.toMatchObject({ verdict: 'clean' });
  });

  it('handles a refused connection and immediately frees capacity', async () => {
    pinClock();
    const { factory } = sockets({ connect: 'refuse' }, ...cleanScripts());
    const scanner = new ClamAvCatalogImageScanner(
      { ...settings, CLAMAV_MAX_CONCURRENT_SCANS: 1 },
      factory,
    );
    await expect(scanner.scan(input)).resolves.toEqual(
      unavailable('connection_failure'),
    );
    await expect(scanner.scan(input)).resolves.toMatchObject({
      verdict: 'clean',
    });
  });

  it.each([
    ['connect', [{ connect: 'stall' }], 2000],
    [
      'backpressured write',
      [{ fragments: [version] }, { blockWriteAt: 1, holdCallbacks: true }],
      5000,
    ],
    ['read', [{ fragments: [version] }, {}], 5000],
    [
      'complete record without EOF',
      [
        { fragments: [version] },
        { fragments: ['stream: OK\0'], keepOpen: true },
      ],
      5000,
    ],
  ] as const)(
    'times out %s and clears sockets, listeners, timers and capacity',
    async (_label, stalled, timeout) => {
      vi.useFakeTimers();
      vi.setSystemTime(now);
      const fixture = sockets(...stalled, ...cleanScripts());
      const scanner = new ClamAvCatalogImageScanner(
        { ...settings, CLAMAV_MAX_CONCURRENT_SCANS: 1 },
        fixture.factory,
      );
      const settled = vi.fn();
      const result = scanner.scan(input).then(settled);
      await vi.advanceTimersByTimeAsync(timeout - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await result;
      expect(settled).toHaveBeenCalledExactlyOnceWith(unavailable('timeout'));
      const last = fixture.opened.at(-1)!;
      last.reply(['stream: OK\0']);
      last.socket.emit('drain');
      await vi.advanceTimersByTimeAsync(0);
      expect(last.destroy).toHaveBeenCalledOnce();
      expect(last.setTimeoutSpy).toHaveBeenLastCalledWith(0);
      expect(
        last.socket
          .eventNames()
          .map((event) => [event, last.socket.listeners(event)]),
      ).toEqual(last.builtInListeners);
      expect(vi.getTimerCount()).toBe(0);
      expect(settled).toHaveBeenCalledTimes(1);
      await expect(scanner.scan(input)).resolves.toMatchObject({
        verdict: 'clean',
      });
    },
  );

  it('shares one overall deadline across both version checks and the stream', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const { factory, opened } = sockets({}, {}, {});
    const scanner = new ClamAvCatalogImageScanner(
      { ...settings, CLAMAV_SCAN_TIMEOUT_MS: 900 },
      factory,
    );
    const result = scanner.scan(input);
    await vi.advanceTimersByTimeAsync(300);
    opened[0].reply([version]);
    await vi.advanceTimersByTimeAsync(300);
    opened[1].reply(['stream: OK\0']);
    await vi.advanceTimersByTimeAsync(300);
    expect(factory).toHaveBeenCalledTimes(3);
    await expect(result).resolves.toEqual(unavailable('timeout'));
  });

  it('cancels a pending DNS query at the connection bound', async () => {
    vi.useFakeTimers();
    const resolve4 = vi
      .spyOn(Resolver.prototype, 'resolve4')
      .mockImplementation(() => {});
    const cancel = vi.spyOn(Resolver.prototype, 'cancel');
    const pending = new ClamAvCatalogImageScanner(settings).scan(input);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toEqual(unavailable('timeout'));
    expect(resolve4).toHaveBeenCalledExactlyOnceWith(
      'clamd.test.invalid.',
      expect.any(Function),
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('admits two scans and immediately rejects a third, then releases successful slots', async () => {
    pinClock();
    const { factory } = sockets(
      { fragments: [version] },
      { fragments: [version] },
      { fragments: ['stream: OK\0'] },
      { fragments: ['stream: OK\0'] },
      { fragments: [version] },
      { fragments: [version] },
      ...cleanScripts(),
    );
    const scanner = new ClamAvCatalogImageScanner(settings, factory);
    const first = scanner.scan(input);
    const second = scanner.scan(input);
    await expect(scanner.scan(input)).resolves.toEqual(
      unavailable('capacity_exhausted'),
    );
    await expect(first).resolves.toMatchObject({ verdict: 'clean' });
    await expect(second).resolves.toMatchObject({ verdict: 'clean' });
    await expect(scanner.scan(input)).resolves.toMatchObject({
      verdict: 'clean',
    });
  });

  it('exchanges complete commands over loopback TCP and resolves the configured DNS name only once', async () => {
    pinClock();
    const resolve4 = vi
      .spyOn(Resolver.prototype, 'resolve4')
      .mockImplementation((_host, ...args) => {
        const callback = args.at(-1);
        if (typeof callback !== 'function')
          throw new Error('Missing DNS callback');
        queueMicrotask(() => callback(null, ['127.0.0.1']));
      });
    const requests: Buffer[] = [];
    const connections = new Set<Socket>();
    const scanFrame = Buffer.concat([
      Buffer.from('zINSTREAM\0'),
      Buffer.from([0, 0, 0, input.length]),
      input,
      Buffer.alloc(4),
    ]);
    const versionFrame = Buffer.from('zVERSION\0');
    const server = createServer((socket) => {
      connections.add(socket);
      socket.on('error', () => socket.destroy());
      socket.once('close', () => connections.delete(socket));
      let request = Buffer.alloc(0);
      socket.on('data', (bytes) => {
        request = Buffer.concat([request, bytes]);
        const isVersion = request[1] === 'V'.charCodeAt(0);
        if (
          request.length < (isVersion ? versionFrame.length : scanFrame.length)
        )
          return;
        requests.push(request);
        if (isVersion) socket.end(version);
        else {
          socket.write('strea');
          setImmediate(() => socket.end('m: OK\0'));
        }
      });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing loopback address');
      const scanner = new ClamAvCatalogImageScanner({
        ...settings,
        CLAMAV_PORT: address.port,
      });
      await expect(scanner.scan(input)).resolves.toMatchObject({
        verdict: 'clean',
      });
      expect(requests).toEqual([versionFrame, scanFrame, versionFrame]);
      expect(resolve4).toHaveBeenCalledExactlyOnceWith(
        'clamd.test.invalid.',
        expect.any(Function),
      );
    } finally {
      for (const socket of connections) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
