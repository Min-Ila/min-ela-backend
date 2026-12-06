export const CATALOG_IMAGE_SCANNER = Symbol('CATALOG_IMAGE_SCANNER');

export type CatalogImageScanFailure =
  | 'configuration_unavailable'
  | 'invalid_input'
  | 'input_too_large'
  | 'capacity_exhausted'
  | 'connection_failure'
  | 'timeout'
  | 'response_limit_exceeded'
  | 'invalid_protocol_response'
  | 'incomplete_result'
  | 'stale_signatures'
  | 'signature_metadata_changed'
  | 'unsupported_policy'
  | 'scan_failure';

export type CatalogImageScanResult =
  | {
      verdict: 'clean';
      evidence: {
        scanPolicyVersion: string;
        scanPassedAt: Date;
        checksum: string;
        sizeBytes: number;
      };
    }
  | { verdict: 'infected' }
  | { verdict: 'unavailable'; reason: CatalogImageScanFailure };

export interface CatalogImageScanner {
  // Legacy scanner implementations can still return verdict strings. Only the
  // evidence-bearing form can be considered by a future publication authority.
  scan(buffer: Buffer): Promise<CatalogImageScanResult | 'clean' | 'infected'>;
}
