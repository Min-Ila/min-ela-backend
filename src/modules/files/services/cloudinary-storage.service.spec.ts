import { PassThrough } from 'node:stream';

import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cloudinary from 'cloudinary';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Environment } from '../../../config/env.validation.js';
import { MAX_CATALOG_IMAGE_BYTES } from '../constants/catalog-image-policy.js';
import { CloudinaryStorageService } from './cloudinary-storage.service.js';

const { uploadStream, resource, signDownload, signRequest } = vi.hoisted(
  () => ({
    uploadStream: vi.fn(),
    resource: vi.fn(),
    signDownload: vi.fn(),
    signRequest: vi.fn(),
  }),
);

vi.mock('cloudinary', () => ({
  default: {
    v2: {
      config: vi.fn(),
      uploader: { upload_stream: uploadStream },
      api: { resource },
      utils: { private_download_url: signDownload, sign_request: signRequest },
    },
  },
}));

describe('CloudinaryStorageService', () => {
  const credentials = {
    CLOUDINARY_CLOUD_NAME: 'test-cloud',
    CLOUDINARY_API_KEY: 'test-key',
    CLOUDINARY_API_SECRET: 'test-secret',
  };
  type Credentials = Partial<Pick<Environment, keyof typeof credentials>>;

  beforeEach(() => {
    vi.mocked(cloudinary.v2.config).mockClear();
    uploadStream.mockReset();
    signRequest.mockReset();
  });

  async function createModule(values: Credentials) {
    return Test.createTestingModule({
      providers: [
        CloudinaryStorageService,
        {
          provide: ConfigService,
          useValue: { get: (name: keyof Credentials) => values[name] },
        },
      ],
    }).compile();
  }

  it.each([
    ['missing', {}],
    [
      'incomplete with an empty placeholder',
      { ...credentials, CLOUDINARY_API_SECRET: '' },
    ],
  ] as const)(
    'fails safely only when %s configuration is requested',
    async (_label, values) => {
      const moduleRef = await createModule(values);
      try {
        const storage = moduleRef.get(CloudinaryStorageService);
        expect(() => storage.getClient()).toThrow(ServiceUnavailableException);
        expect(cloudinary.v2.config).not.toHaveBeenCalled();
      } finally {
        await moduleRef.close();
      }
    },
  );

  it('configures and returns the v2 client only when requested', async () => {
    const moduleRef = await createModule(credentials);
    try {
      const storage = moduleRef.get(CloudinaryStorageService);
      expect(cloudinary.v2.config).not.toHaveBeenCalled();

      expect(storage.getClient()).toBe(cloudinary.v2);
      expect(cloudinary.v2.config).toHaveBeenCalledExactlyOnceWith({
        cloud_name: credentials.CLOUDINARY_CLOUD_NAME,
        api_key: credentials.CLOUDINARY_API_KEY,
        api_secret: credentials.CLOUDINARY_API_SECRET,
        secure: true,
      });
    } finally {
      await moduleRef.close();
    }
  });

  it('sends the original buffer with authenticated, non-overwriting upload options', async () => {
    const moduleRef = await createModule(credentials);
    const storageKey = 'catalog/test-id';
    const buffer = Buffer.from('test bytes');
    const stream = new PassThrough();
    const end = vi.spyOn(stream, 'end');
    stream.resume();
    uploadStream.mockImplementation((_options, callback) => {
      stream.once('finish', () =>
        callback(undefined, {
          public_id: storageKey,
          resource_type: 'image',
          type: 'authenticated',
          bytes: buffer.length,
        }),
      );
      return stream;
    });

    try {
      const storage = moduleRef.get(CloudinaryStorageService);
      await expect(
        storage.uploadAuthenticatedImage(storageKey, buffer),
      ).resolves.toBeUndefined();
      expect(uploadStream).toHaveBeenCalledExactlyOnceWith(
        {
          public_id: storageKey,
          resource_type: 'image',
          type: 'authenticated',
          overwrite: false,
          disable_promises: true,
          timeout: 15_000,
        },
        expect.any(Function),
      );
      expect(end.mock.calls[0][0]).toBe(buffer);
    } finally {
      await moduleRef.close();
    }
  });

  it.each([
    'timeout',
    'existing asset',
    'unexpected delivery type',
    'unexpected byte count',
  ] as const)(
    'returns a safe error when upload confirmation is uncertain: %s',
    async (outcome) => {
      const moduleRef = await createModule(credentials);
      const buffer = Buffer.from('test bytes');
      const storageKey = 'catalog/test-id';
      const stream = new PassThrough();
      stream.resume();
      uploadStream.mockImplementation((_options, callback) => {
        stream.once('finish', () => {
          if (outcome === 'timeout') {
            callback(new Error('raw provider diagnostic'));
          } else {
            callback(undefined, {
              public_id: storageKey,
              resource_type: 'image',
              type:
                outcome === 'unexpected delivery type'
                  ? 'upload'
                  : 'authenticated',
              bytes:
                outcome === 'unexpected byte count'
                  ? buffer.length + 1
                  : buffer.length,
              existing: outcome === 'existing asset',
            });
          }
        });
        return stream;
      });

      try {
        const storage = moduleRef.get(CloudinaryStorageService);
        await expect(
          storage.uploadAuthenticatedImage(storageKey, buffer),
        ).rejects.toMatchObject({
          status: 503,
          message: 'File storage could not confirm the upload',
        });
      } finally {
        await moduleRef.close();
      }
    },
  );
  it('provides only the internal original download without an asset-ID delivery fallback', async () => {
    const moduleRef = await createModule(credentials);
    try {
      expect(moduleRef.get(CloudinaryStorageService)).not.toHaveProperty(
        'createAuthenticatedImageUrl',
      );
      expect(resource).not.toHaveBeenCalled();
      expect(signRequest).not.toHaveBeenCalled();
    } finally {
      await moduleRef.close();
    }
  });

  describe('downloadAuthenticatedOriginal', () => {
    const storageKey = 'catalog/test-id';
    const signedUrl =
      'https://api.cloudinary.com/v1_1/test-cloud/image/download?signature=mock';
    const fetchMock = vi.fn<typeof fetch>();
    let moduleRef: Awaited<ReturnType<typeof createModule>>;
    let storage: CloudinaryStorageService;

    beforeEach(async () => {
      resource.mockReset().mockResolvedValue({
        public_id: storageKey,
        resource_type: 'image',
        type: 'authenticated',
        format: 'png',
      });
      signDownload.mockReset().mockReturnValue(signedUrl);
      fetchMock.mockReset();
      vi.stubGlobal('fetch', fetchMock);
      moduleRef = await createModule(credentials);
      storage = moduleRef.get(CloudinaryStorageService);
    });

    afterEach(async () => {
      vi.unstubAllGlobals();
      await moduleRef.close();
    });

    it('signs the provider’s original format and returns unmodified bytes', async () => {
      const bytes = new Uint8Array([0x01, 0x02, 0xff]);
      fetchMock.mockResolvedValue(
        new Response(bytes, {
          headers: { 'Content-Length': String(bytes.length) },
        }),
      );

      await expect(
        storage.downloadAuthenticatedOriginal(storageKey),
      ).resolves.toEqual(Buffer.from(bytes));
      expect(resource).toHaveBeenCalledExactlyOnceWith(
        storageKey,
        expect.objectContaining({
          resource_type: 'image',
          type: 'authenticated',
          timeout: 15_000,
        }),
      );
      expect(signDownload).toHaveBeenCalledExactlyOnceWith(storageKey, 'png', {
        resource_type: 'image',
        type: 'authenticated',
        expires_at: expect.any(Number),
      });
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(new URL(signedUrl), {
        headers: { 'Accept-Encoding': 'identity' },
        redirect: 'error',
        signal: expect.any(AbortSignal),
      });
    });

    it('pins the provider asset and revision across the bounded original download', async () => {
      const original = {
        public_id: storageKey,
        resource_type: 'image',
        type: 'authenticated',
        format: 'png',
        asset_id: 'asset-123',
        version_id: 'revision-456',
      };
      resource.mockResolvedValue(original);
      fetchMock.mockResolvedValueOnce(new Response('bytes'));
      await expect(
        storage.observeAuthenticatedOriginal(storageKey),
      ).resolves.toEqual({
        storageKey,
        assetId: 'asset-123',
        revision: 'revision-456',
        buffer: Buffer.from('bytes'),
      });
      expect(resource).toHaveBeenCalledTimes(2);

      resource
        .mockResolvedValueOnce(original)
        .mockResolvedValueOnce({ ...original, version_id: 'replaced' });
      fetchMock.mockResolvedValueOnce(new Response('bytes'));
      await expect(
        storage.observeAuthenticatedOriginal(storageKey),
      ).rejects.toMatchObject({ status: 503 });
    });

    it('classifies a missing original separately from a storage outage', async () => {
      resource.mockRejectedValueOnce({
        error: { http_code: 404, message: 'raw provider details' },
      });
      await expect(
        storage.downloadAuthenticatedOriginal(storageKey),
      ).rejects.toMatchObject({
        status: 404,
        message: 'Stored image was not found',
      });
      expect(fetchMock).not.toHaveBeenCalled();

      fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
      await expect(
        storage.downloadAuthenticatedOriginal(storageKey),
      ).rejects.toMatchObject({
        status: 404,
        message: 'Stored image was not found',
      });
    });

    it.each(['advertised size', 'chunked body'] as const)(
      'cancels downloads that exceed the maximum according to the %s',
      async (kind) => {
        const cancel = vi.fn();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            if (kind === 'chunked body') {
              controller.enqueue(new Uint8Array(MAX_CATALOG_IMAGE_BYTES));
              controller.enqueue(new Uint8Array(1));
            }
          },
          cancel,
        });
        const headers =
          kind === 'advertised size'
            ? { 'Content-Length': String(MAX_CATALOG_IMAGE_BYTES + 1) }
            : undefined;
        fetchMock.mockResolvedValue(new Response(stream, { headers }));

        await expect(
          storage.downloadAuthenticatedOriginal(storageKey),
        ).rejects.toMatchObject({
          status: 413,
          message: 'Stored image exceeds 5 MiB',
        });
        expect(cancel).toHaveBeenCalledOnce();
      },
    );

    it('treats a network error or incomplete response as retryable without exposing details', async () => {
      fetchMock
        .mockRejectedValueOnce(new Error('raw network diagnostic'))
        .mockResolvedValueOnce(
          new Response(new Uint8Array([1]), {
            headers: { 'Content-Length': '2' },
          }),
        );

      for (let attempt = 0; attempt < 2; attempt++) {
        await expect(
          storage.downloadAuthenticatedOriginal(storageKey),
        ).rejects.toMatchObject({
          status: 503,
          message: 'Stored image download is unavailable',
        });
      }
    });

    it('rejects an unexpected signed URL origin before issuing a request', async () => {
      signDownload.mockReturnValue(
        'https://unexpected.example/v1_1/test-cloud/image/download',
      );

      await expect(
        storage.downloadAuthenticatedOriginal(storageKey),
      ).rejects.toMatchObject({
        status: 503,
        message: 'Stored image download is unavailable',
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
