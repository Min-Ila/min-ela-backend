import { createHash } from 'node:crypto';

import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import sharp from 'sharp';
import type { Metadata } from 'sharp';

import {
  CATALOG_IMAGE_MIME_TYPES,
  MAX_CATALOG_IMAGE_BYTES,
  MAX_CATALOG_IMAGE_PIXELS,
} from '../constants/catalog-image-policy.js';
import type { CatalogImageMimeType } from '../constants/catalog-image-policy.js';

export interface DeclaredImageMetadata {
  mimeType: string;
  sizeBytes: number;
  checksum?: string;
}

interface ValidatedCatalogImage {
  mimeType: CatalogImageMimeType;
  sizeBytes: number;
  checksum: string;
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function assertStaticPng(buffer: Buffer): void {
  for (let offset = pngSignature.length; offset + 12 <= buffer.length;) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > buffer.length) break;
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      throw new BadRequestException(
        'Animated catalog images are not supported',
      );
    }
    if (type === 'IEND' && length === 0 && end === buffer.length) return;
    offset = end;
  }
  throw new BadRequestException('Catalog image is corrupt');
}

function assertStaticWebp(buffer: Buffer): void {
  if (buffer.readUInt32LE(4) + 8 !== buffer.length) {
    throw new BadRequestException('Catalog image is corrupt');
  }
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString('latin1', offset, offset + 4);
    const length = buffer.readUInt32LE(offset + 4);
    const end = offset + 8 + length + (length % 2);
    if (end > buffer.length) break;
    if (
      type === 'ANIM' ||
      type === 'ANMF' ||
      (type === 'VP8X' && length > 0 && (buffer[offset + 8] & 0x02) !== 0)
    ) {
      throw new BadRequestException(
        'Animated catalog images are not supported',
      );
    }
    offset = end;
  }
  if (offset !== buffer.length) {
    throw new BadRequestException('Catalog image is corrupt');
  }
}

function hasStaticAvifBrand(buffer: Buffer): boolean {
  if (buffer.length < 16 || buffer.toString('latin1', 4, 8) !== 'ftyp') {
    return false;
  }
  let headerSize = 8;
  let boxSize = buffer.readUInt32BE(0);
  if (boxSize === 1) {
    headerSize = 16;
    const extendedSize = buffer.readBigUInt64BE(8);
    if (extendedSize > BigInt(buffer.length)) return false;
    boxSize = Number(extendedSize);
  }
  if (
    boxSize > buffer.length ||
    boxSize < headerSize + 8 ||
    (boxSize - headerSize - 8) % 4 !== 0
  ) {
    return false;
  }

  const majorBrand = buffer.toString('latin1', headerSize, headerSize + 4);
  let avif = majorBrand === 'avif';
  let sequence = majorBrand === 'avis';
  // Skip the minor version and inspect only the FileTypeBox's compatible brands.
  for (let offset = headerSize + 8; offset < boxSize; offset += 4) {
    const brand = buffer.toString('latin1', offset, offset + 4);
    avif ||= brand === 'avif';
    sequence ||= brand === 'avis';
  }
  if (sequence) {
    throw new BadRequestException('Animated catalog images are not supported');
  }
  return avif;
}

function detectStaticImage(buffer: Buffer): CatalogImageMimeType {
  if (buffer.subarray(0, pngSignature.length).equals(pngSignature)) {
    assertStaticPng(buffer);
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP'
  ) {
    assertStaticWebp(buffer);
    return 'image/webp';
  }
  if (buffer.length >= 2 && buffer.readUInt16BE(0) === 0xffd8) {
    return 'image/jpeg';
  }
  if (hasStaticAvifBrand(buffer)) return 'image/avif';

  throw new UnsupportedMediaTypeException('Unsupported catalog image format');
}

async function assertDecodable(
  buffer: Buffer,
  mimeType: CatalogImageMimeType,
): Promise<void> {
  const image = sharp(buffer, {
    failOn: 'warning',
    limitInputPixels: MAX_CATALOG_IMAGE_PIXELS,
    pages: 1,
  });
  let metadata: Metadata;
  try {
    metadata = await image.metadata();
  } catch {
    throw new BadRequestException(
      'Catalog image is corrupt or exceeds decoding limits',
    );
  }
  if ((metadata.pages ?? 1) > 1) {
    throw new BadRequestException('Animated catalog images are not supported');
  }
  const expectedFormat = mimeType === 'image/avif' ? 'heif' : mimeType.slice(6);
  if (
    metadata.format !== expectedFormat ||
    (mimeType === 'image/avif' && metadata.compression !== 'av1')
  ) {
    throw new UnsupportedMediaTypeException('Unsupported catalog image format');
  }
  if (metadata.width * metadata.height > MAX_CATALOG_IMAGE_PIXELS) {
    throw new PayloadTooLargeException('Catalog image exceeds decoding limits');
  }
  try {
    // Statistics force a pixel decode without returning a full pixel buffer to JS.
    await image.stats();
  } catch {
    throw new BadRequestException(
      'Catalog image is corrupt or exceeds decoding limits',
    );
  }
}

export async function validateCatalogImage(
  buffer: Buffer,
  declared: DeclaredImageMetadata,
): Promise<ValidatedCatalogImage> {
  const sizeBytes = buffer.length;
  if (sizeBytes === 0) {
    throw new BadRequestException('Catalog image is empty');
  }
  if (sizeBytes > MAX_CATALOG_IMAGE_BYTES) {
    throw new PayloadTooLargeException('Catalog image exceeds 5 MiB');
  }
  if (declared.sizeBytes !== sizeBytes) {
    throw new BadRequestException(
      'Declared size does not match the catalog image',
    );
  }
  if (
    !CATALOG_IMAGE_MIME_TYPES.some((mimeType) => mimeType === declared.mimeType)
  ) {
    throw new UnsupportedMediaTypeException(
      'Unsupported catalog image MIME type',
    );
  }
  const mimeType = detectStaticImage(buffer);
  if (declared.mimeType !== mimeType) {
    throw new BadRequestException(
      'Declared MIME type does not match the catalog image',
    );
  }

  const checksum = createHash('sha256').update(buffer).digest('hex');
  if (
    declared.checksum !== undefined &&
    (typeof declared.checksum !== 'string' ||
      declared.checksum.length !== 64 ||
      declared.checksum.toLowerCase() !== checksum)
  ) {
    throw new BadRequestException(
      'Client checksum does not match the catalog image',
    );
  }

  await assertDecodable(buffer, mimeType);
  return { mimeType, sizeBytes, checksum };
}
