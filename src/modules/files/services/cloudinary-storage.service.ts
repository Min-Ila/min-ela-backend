import {
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cloudinary from 'cloudinary';

import type { Environment } from '../../../config/env.validation.js';
import { MAX_CATALOG_IMAGE_BYTES } from '../constants/catalog-image-policy.js';

const cloudinaryApiOrigin = 'https://api.cloudinary.com';
const originalRequestTimeoutMs = 15_000;
const imageAccessDurationSeconds = 15 * 60;

@Injectable()
export class CloudinaryStorageService {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  getClient(): typeof cloudinary.v2 {
    const cloudName = this.config.get('CLOUDINARY_CLOUD_NAME', { infer: true });
    const apiKey = this.config.get('CLOUDINARY_API_KEY', { infer: true });
    const apiSecret = this.config.get('CLOUDINARY_API_SECRET', { infer: true });

    if (!cloudName || !apiKey || !apiSecret) {
      throw new ServiceUnavailableException('File storage is unavailable');
    }

    cloudinary.v2.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });

    return cloudinary.v2;
  }

  async uploadAuthenticatedImage(
    storageKey: string,
    buffer: Buffer,
  ): Promise<void> {
    try {
      const client = this.getClient();
      await new Promise<void>((resolve, reject) => {
        const stream = client.uploader.upload_stream(
          {
            public_id: storageKey,
            resource_type: 'image',
            type: 'authenticated',
            overwrite: false,
            disable_promises: true,
          },
          (error, result) => {
            if (
              error ||
              !result ||
              result.existing === true ||
              result.public_id !== storageKey ||
              result.resource_type !== 'image' ||
              result.type !== 'authenticated' ||
              result.bytes !== buffer.length
            ) {
              reject(
                new Error('Cloudinary did not confirm the expected upload'),
              );
              return;
            }
            resolve();
          },
        );
        stream.once('error', reject);
        stream.end(buffer);
      });
    } catch {
      throw new ServiceUnavailableException(
        'File storage could not confirm the upload',
      );
    }
  }

  async downloadAuthenticatedOriginal(storageKey: string): Promise<Buffer> {
    try {
      const client = this.getClient();
      // Use Cloudinary's original format so the download never requests conversion.
      const { format } = await this.getAuthenticatedImageResource(
        client,
        storageKey,
      );

      const url = new URL(
        client.utils.private_download_url(storageKey, format, {
          resource_type: 'image',
          type: 'authenticated',
          expires_at: Math.floor(Date.now() / 1000) + 60,
        }),
      );
      if (
        url.origin !== cloudinaryApiOrigin ||
        url.username ||
        url.password ||
        !/^\/v1_1\/[^/]+\/image\/download$/.test(url.pathname)
      ) {
        throw new ServiceUnavailableException(
          'Stored image download is unavailable',
        );
      }

      return await this.readOriginal(url);
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof PayloadTooLargeException ||
        error instanceof UnprocessableEntityException
      ) {
        throw error;
      }
      const providerError = error as
        | {
            http_code?: number;
            error?: { http_code?: number };
          }
        | null
        | undefined;
      if (
        (providerError?.error?.http_code ?? providerError?.http_code) === 404
      ) {
        throw new NotFoundException('Stored image was not found');
      }
      throw new ServiceUnavailableException(
        'Stored image download is unavailable',
      );
    }
  }

  async createAuthenticatedImageUrl(storageKey: string): Promise<string> {
    try {
      const client = this.getClient();
      const cloudName = this.config.get('CLOUDINARY_CLOUD_NAME', {
        infer: true,
      });
      if (!cloudName || !/^[a-z0-9_-]+$/i.test(cloudName)) {
        throw new Error('Invalid Cloudinary cloud name');
      }

      const { asset_id: assetId } = await this.getAuthenticatedImageResource(
        client,
        storageKey,
      );
      if (typeof assetId !== 'string' || !/^[a-z0-9-]+$/i.test(assetId)) {
        throw new Error('Cloudinary did not return an asset ID');
      }
      const timestamp = Math.floor(Date.now() / 1000);
      const expiresAt = timestamp + imageAccessDurationSeconds;
      const { signature, api_key: apiKey } = client.utils.sign_request({
        asset_id: assetId,
        timestamp,
        expires_at: expiresAt,
      });
      const url = new URL(
        `/v1_1/${encodeURIComponent(cloudName)}/asset/download`,
        cloudinaryApiOrigin,
      );
      url.search = new URLSearchParams({
        asset_id: assetId,
        timestamp: String(timestamp),
        expires_at: String(expiresAt),
        signature,
        api_key: apiKey,
      }).toString();
      return url.toString();
    } catch {
      throw new ServiceUnavailableException(
        'Protected image delivery is unavailable',
      );
    }
  }

  private async getAuthenticatedImageResource(
    client: typeof cloudinary.v2,
    storageKey: string,
  ) {
    const resource: {
      public_id?: string;
      resource_type?: string;
      type?: string;
      format?: string;
      asset_id?: string;
    } = await client.api.resource(storageKey, {
      resource_type: 'image',
      type: 'authenticated',
      timeout: originalRequestTimeoutMs,
      upload_prefix: cloudinaryApiOrigin,
    });

    if (
      typeof resource?.format !== 'string' ||
      !/^[a-z0-9]+$/i.test(resource.format)
    ) {
      throw new ServiceUnavailableException(
        'Stored image format could not be determined',
      );
    }
    if (
      resource.public_id !== storageKey ||
      resource.resource_type !== 'image' ||
      resource.type !== 'authenticated'
    ) {
      throw new UnprocessableEntityException(
        'Stored image does not match the protected original',
      );
    }
    return { format: resource.format, asset_id: resource.asset_id };
  }

  private async readOriginal(url: URL): Promise<Buffer> {
    const response = await fetch(url, {
      headers: { 'Accept-Encoding': 'identity' },
      redirect: 'error',
      signal: AbortSignal.timeout(originalRequestTimeoutMs),
    });
    const reader = response.body?.getReader();
    try {
      if (response.status === 404) {
        throw new NotFoundException('Stored image was not found');
      }
      const encoding = response.headers.get('content-encoding');
      if (
        response.status !== 200 ||
        !reader ||
        (encoding !== null && encoding.toLowerCase() !== 'identity')
      ) {
        throw new ServiceUnavailableException(
          'Stored image download is unavailable',
        );
      }

      const contentLength = response.headers.get('content-length');
      const capacity =
        contentLength === null
          ? MAX_CATALOG_IMAGE_BYTES
          : Number(contentLength);
      if (capacity > MAX_CATALOG_IMAGE_BYTES) {
        throw new PayloadTooLargeException('Stored image exceeds 5 MiB');
      }
      if (!Number.isSafeInteger(capacity) || capacity < 0) {
        throw new ServiceUnavailableException(
          'Stored image download is unavailable',
        );
      }

      const buffer = Buffer.alloc(capacity);
      let bytesRead = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const total = bytesRead + value.byteLength;
        if (total > MAX_CATALOG_IMAGE_BYTES) {
          throw new PayloadTooLargeException('Stored image exceeds 5 MiB');
        }
        if (total > capacity) {
          throw new ServiceUnavailableException(
            'Stored image download is incomplete',
          );
        }
        buffer.set(value, bytesRead);
        bytesRead = total;
      }

      if (contentLength !== null && bytesRead !== capacity) {
        throw new ServiceUnavailableException(
          'Stored image download is incomplete',
        );
      }
      return buffer.subarray(0, bytesRead);
    } finally {
      if (reader) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    }
  }
}
