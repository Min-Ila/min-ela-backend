import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';

import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  MAX_CATALOG_IMAGE_BYTES,
  MAX_CATALOG_IMAGE_PIXELS,
} from '../constants/catalog-image-policy.js';
import { validateCatalogImage } from './catalog-image-validation.js';

function declared(buffer: Buffer, mimeType = 'image/png') {
  return { mimeType, sizeBytes: buffer.length };
}

describe('catalog image validation', () => {
  const formats = ['avif', 'webp', 'jpeg', 'png'] as const;
  const fixtures = new Map<(typeof formats)[number], Buffer>();

  beforeAll(async () => {
    for (const format of formats) {
      fixtures.set(
        format,
        await sharp({
          create: {
            width: 8,
            height: 6,
            channels: 3,
            background: '#366a93',
          },
        })
          .toFormat(format)
          .toBuffer(),
      );
    }
  });

  it.each(formats)(
    'accepts a static %s and hashes the original bytes',
    async (format) => {
      const buffer = fixtures.get(format)!;
      const metadata = declared(buffer, `image/${format}`);
      const checksum = createHash('sha256').update(buffer).digest('hex');

      await expect(validateCatalogImage(buffer, metadata)).resolves.toEqual({
        ...metadata,
        checksum,
      });
    },
  );

  it('rejects empty and oversized buffers before considering declared metadata', async () => {
    await expect(
      validateCatalogImage(Buffer.alloc(0), declared(Buffer.alloc(0))),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      validateCatalogImage(Buffer.alloc(MAX_CATALOG_IMAGE_BYTES + 1), {
        mimeType: 'image/png',
        sizeBytes: 1,
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('rejects bytes with an unsupported format and an unsupported declared MIME type', async () => {
    const text = Buffer.from('not an image');
    const png = fixtures.get('png')!;

    await expect(
      validateCatalogImage(text, declared(text)),
    ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
    await expect(
      validateCatalogImage(png, declared(png, 'image/gif')),
    ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
  });

  it('rejects non-AVIF HEIF brands even when the file is declared as AVIF', async () => {
    const buffer = Buffer.from(fixtures.get('avif')!);
    const brandBoxSize = buffer.readUInt32BE(0);
    for (let offset = 8; offset < brandBoxSize; offset += 4) {
      if (
        offset !== 12 &&
        buffer.toString('latin1', offset, offset + 4) === 'avif'
      ) {
        buffer.write('heic', offset, 'latin1');
      }
    }

    await expect(
      validateCatalogImage(buffer, declared(buffer, 'image/avif')),
    ).rejects.toBeInstanceOf(UnsupportedMediaTypeException);
  });

  it('rejects corrupt pixel data even when the decoder can read the image headers', async () => {
    const jpeg = fixtures.get('jpeg')!;
    const corrupt = jpeg.subarray(0, jpeg.length - 2);
    await expect(sharp(corrupt).metadata()).resolves.toMatchObject({
      format: 'jpeg',
    });

    await expect(
      validateCatalogImage(corrupt, declared(corrupt, 'image/jpeg')),
    ).rejects.toThrow('Catalog image is corrupt');
  });

  it('rejects animated WebP', async () => {
    const frameBytes = 8 * 6 * 3;
    const frames = Buffer.alloc(frameBytes * 2);
    frames.fill(0xff, frameBytes);
    const animated = await sharp(frames, {
      raw: { width: 8, height: 12, channels: 3, pageHeight: 6 },
    })
      .webp({ delay: [100, 100] })
      .toBuffer();

    await expect(
      validateCatalogImage(animated, declared(animated, 'image/webp')),
    ).rejects.toThrow('Animated catalog images are not supported');
  });

  it('rejects a PNG animation chunk and the AVIF sequence brand', async () => {
    const png = fixtures.get('png')!;
    const animationControl = Buffer.alloc(20);
    animationControl.writeUInt32BE(8);
    animationControl.write('acTL', 4);
    animationControl.writeUInt32BE(1, 8);
    animationControl.writeUInt32BE(crc32(animationControl.subarray(4, 16)), 16);
    const apng = Buffer.concat([
      png.subarray(0, 33),
      animationControl,
      png.subarray(33),
    ]);
    const avifSequence = Buffer.from(fixtures.get('avif')!);
    avifSequence.write('avis', 8, 'latin1');

    await expect(validateCatalogImage(apng, declared(apng))).rejects.toThrow(
      'Animated catalog images are not supported',
    );
    await expect(
      validateCatalogImage(avifSequence, declared(avifSequence, 'image/avif')),
    ).rejects.toThrow('Animated catalog images are not supported');
  });

  it('rejects metadata mismatches', async () => {
    const png = fixtures.get('png')!;
    await expect(
      validateCatalogImage(png, declared(png, 'image/jpeg')),
    ).rejects.toThrow('Declared MIME type does not match');
    await expect(
      validateCatalogImage(png, {
        ...declared(png),
        sizeBytes: png.length - 1,
      }),
    ).rejects.toThrow('Declared size does not match');
  });

  it('checks a supplied SHA-256, accepts uppercase hex and rejects malformed or mismatched values', async () => {
    const png = fixtures.get('png')!;
    const checksum = createHash('sha256').update(png).digest('hex');
    await expect(
      validateCatalogImage(png, {
        ...declared(png),
        checksum: checksum.toUpperCase(),
      }),
    ).resolves.toMatchObject({ checksum });

    for (const invalid of ['0'.repeat(64), 'not-a-checksum']) {
      await expect(
        validateCatalogImage(png, { ...declared(png), checksum: invalid }),
      ).rejects.toThrow('Client checksum does not match');
    }
  });

  it('rejects a small compressed input whose dimensions exceed the decoding budget', async () => {
    const png = Buffer.from(fixtures.get('png')!);
    const width = Math.floor(MAX_CATALOG_IMAGE_PIXELS / 6) + 1;
    png.writeUInt32BE(width, 16);
    png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
    expect(png.length).toBeLessThan(MAX_CATALOG_IMAGE_BYTES);

    await expect(validateCatalogImage(png, declared(png))).rejects.toThrow(
      'exceeds decoding limits',
    );
  });
});
