import { Resolver } from 'node:dns';
import { isIP, Socket } from 'node:net';
import type { LookupFunction } from 'node:net';

import type { CatalogImageScanFailure } from './catalog-image-scanner.js';

const CONNECT_TIMEOUT_MS = 2_000;
const SOCKET_IDLE_TIMEOUT_MS = 5_000;
const MAX_REPLY_BYTES = 1_024;
const CHUNK_BYTES = 32 * 1024;

export type ClamdSocketFactory = () => Socket;

export class ClamdFailure extends Error {
  constructor(readonly reason: CatalogImageScanFailure) {
    super(reason);
  }
}

function* requestFrames(original?: Buffer) {
  if (!original) {
    yield { data: Buffer.from('zVERSION\0'), payloadBytes: 0, terminal: true };
    return;
  }
  yield { data: Buffer.from('zINSTREAM\0'), payloadBytes: 0, terminal: false };
  for (let offset = 0; offset < original.length; offset += CHUNK_BYTES) {
    const payloadBytes = Math.min(original.length - offset, CHUNK_BYTES);
    const frame = Buffer.allocUnsafe(4 + payloadBytes);
    frame.writeUInt32BE(payloadBytes);
    original.copy(frame, 4, offset, offset + payloadBytes);
    yield { data: frame, payloadBytes, terminal: false };
  }
  yield { data: Buffer.alloc(4), payloadBytes: 0, terminal: true };
}

interface ClamdReply {
  record: string;
  peer: string;
  payloadBytes: number;
  completeRequest: boolean;
}

export class ClamdTransport {
  constructor(
    private readonly port: number,
    private readonly createSocket: ClamdSocketFactory = () =>
      new Socket({ allowHalfOpen: true }),
  ) {}

  async exchange(
    host: string,
    signal: AbortSignal,
    original?: Buffer,
  ): Promise<ClamdReply> {
    if (signal.aborted) throw new ClamdFailure('timeout');
    const socket = this.createSocket();

    return new Promise<ClamdReply>((resolve, reject) => {
      const frames = requestFrames(original);
      const reply = Buffer.alloc(MAX_REPLY_BYTES);
      let replyLength = 0;
      let terminated = false;
      let peer = '';
      let settled = false;
      let terminalQueued = false;
      let earlyReply = false;
      let pendingWrites = 0;
      let payloadBytes = 0;
      let record: string | undefined;
      let resolver: Resolver | undefined;

      const connectTimer = setTimeout(onTimeout, CONNECT_TIMEOUT_MS);

      function cleanup() {
        settled = true;
        clearTimeout(connectTimer);
        resolver?.cancel();
        signal.removeEventListener('abort', onTimeout);
        socket.setTimeout(0);
        socket.off('timeout', onTimeout);
        socket.off('connect', onConnect);
        socket.off('drain', writeFrames);
        socket.off('data', onData);
        socket.off('end', onEnd);
        // Keep the error handler until close in case destroy races a TCP error.
        socket.destroy();
      }

      function fail(reason: CatalogImageScanFailure) {
        if (settled) return;
        cleanup();
        reject(new ClamdFailure(reason));
      }

      function onTimeout() {
        fail('timeout');
      }

      function onError() {
        fail('connection_failure');
      }

      function onClose() {
        socket.off('error', onError);
        fail(peer ? 'incomplete_result' : 'connection_failure');
      }

      function finishIfReady() {
        if (settled || record === undefined) return;
        const completeRequest = terminalQueued && !earlyReply;
        if (completeRequest && pendingWrites !== 0) return;
        cleanup();
        resolve({ record, peer, payloadBytes, completeRequest });
      }

      function writeFrames() {
        try {
          while (!settled && !terminalQueued) {
            const frame = frames.next().value;
            if (!frame) return fail('incomplete_result');
            terminalQueued = frame.terminal;
            pendingWrites++;
            const canContinue = socket.write(frame.data, (error) => {
              if (error) return onError();
              pendingWrites--;
              payloadBytes += frame.payloadBytes;
              finishIfReady();
            });
            if (!canContinue) return;
          }
        } catch {
          onError();
        }
      }

      function onConnect() {
        clearTimeout(connectTimer);
        peer = socket.remoteAddress ?? '';
        if (!isIP(peer)) return onError();
        socket.setTimeout(SOCKET_IDLE_TIMEOUT_MS);
        socket.on('data', onData);
        socket.once('end', onEnd);
        writeFrames();
      }

      function onData(chunk: Buffer) {
        if (replyLength + chunk.length > MAX_REPLY_BYTES) {
          return fail('response_limit_exceeded');
        }
        const terminator = chunk.indexOf(0);
        if (
          terminated ||
          (terminator !== -1 && terminator !== chunk.length - 1)
        ) {
          return fail('invalid_protocol_response');
        }
        earlyReply ||= !terminalQueued;
        chunk.copy(reply, replyLength);
        replyLength += chunk.length;
        terminated = terminator !== -1;
      }

      function onEnd() {
        if (!terminated) return fail('incomplete_result');
        record = reply.toString('latin1', 0, replyLength - 1);
        if (!/^[\x20-\x7e]+$/.test(record)) {
          return fail('invalid_protocol_response');
        }
        finishIfReady();
      }

      const lookup: LookupFunction = (hostname, _options, callback) => {
        // Cancellable DNS shares the connection budget with the TCP handshake.
        const request = new Resolver({ timeout: CONNECT_TIMEOUT_MS, tries: 1 });
        resolver = request;
        function resolved(
          error: NodeJS.ErrnoException | null,
          addresses: string[],
        ) {
          if (settled) return;
          if (error || addresses.length !== 1) return onError();
          callback(null, addresses[0], isIP(addresses[0]));
        }
        request.resolve4(`${hostname}.`, (error, addresses) => {
          if (settled) return;
          if (error?.code === 'ENODATA' || error?.code === 'ENOTFOUND') {
            request.resolve6(`${hostname}.`, resolved);
          } else {
            resolved(error, addresses);
          }
        });
      };

      socket.on('error', onError);
      socket.once('close', onClose);
      socket.once('connect', onConnect);
      socket.on('drain', writeFrames);
      socket.on('timeout', onTimeout);
      signal.addEventListener('abort', onTimeout, { once: true });
      try {
        socket.connect(
          isIP(host)
            ? { host, port: this.port }
            : { host, port: this.port, autoSelectFamily: false, lookup },
        );
      } catch {
        onError();
      }
    });
  }
}
