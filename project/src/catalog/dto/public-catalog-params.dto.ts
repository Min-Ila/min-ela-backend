import { Transform, type TransformFnParams } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export const maxCatalogId = 2_147_483_647;

export function parseCatalogId({ value }: TransformFnParams): unknown {
  return typeof value === 'string' && /^[0-9]+$/.test(value)
    ? Number(value)
    : value;
}

export class PublicServiceParamsDto {
  @Transform(parseCatalogId)
  @IsInt()
  @Min(1)
  @Max(maxCatalogId)
  serviceId: number;
}

export class PublicPackageParamsDto {
  @Transform(parseCatalogId)
  @IsInt()
  @Min(1)
  @Max(maxCatalogId)
  packageId: number;
}

export class ComponentParamsDto {
  @Transform(parseCatalogId)
  @IsInt()
  @Min(1)
  @Max(maxCatalogId)
  componentId: number;
}
