export const MAX_CATALOG_IMAGE_BYTES = 5 * 1024 * 1024;
// Bound decompression cost independently of the compressed upload size.
export const MAX_CATALOG_IMAGE_PIXELS = 16_000_000;

export const CATALOG_IMAGE_MIME_TYPES = [
  'image/avif',
  'image/webp',
  'image/jpeg',
  'image/png',
] as const;

export type CatalogImageMimeType = (typeof CATALOG_IMAGE_MIME_TYPES)[number];

export enum CatalogImagePurpose {
  SERVICE_COVER = 'SERVICE_COVER',
  PACKAGE_COVER = 'PACKAGE_COVER',
}
