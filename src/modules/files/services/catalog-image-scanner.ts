export const CATALOG_IMAGE_SCANNER = Symbol('CATALOG_IMAGE_SCANNER');

export interface CatalogImageScanner {
  scan(buffer: Buffer): Promise<'clean' | 'infected'>;
}
