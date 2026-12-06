import { ServiceComponentCode } from './service-component-code.js';

export const ServiceSlug = {
  BOX_RENTAL: 'box-rental',
  BOX_RENTAL_MOVING: 'box-rental-moving',
  FURNITURE_MOVING: 'furniture-moving',
  FULL_MOVING: 'full-moving',
} as const;

export const serviceComponentsBySlug: ReadonlyMap<
  string,
  readonly ServiceComponentCode[]
> = new Map([
  [
    ServiceSlug.BOX_RENTAL,
    [ServiceComponentCode.BOX_RENTAL, ServiceComponentCode.TEMPORARY_STORAGE],
  ],
  [
    ServiceSlug.BOX_RENTAL_MOVING,
    [
      ServiceComponentCode.BOX_RENTAL,
      ServiceComponentCode.TRANSPORTATION,
      ServiceComponentCode.PACKING,
      ServiceComponentCode.TEMPORARY_STORAGE,
    ],
  ],
  [
    ServiceSlug.FURNITURE_MOVING,
    [
      ServiceComponentCode.TRANSPORTATION,
      ServiceComponentCode.TEMPORARY_STORAGE,
    ],
  ],
  [
    ServiceSlug.FULL_MOVING,
    [
      ServiceComponentCode.BOX_RENTAL,
      ServiceComponentCode.TRANSPORTATION,
      ServiceComponentCode.PACKING,
      ServiceComponentCode.DISASSEMBLY,
      ServiceComponentCode.ASSEMBLY,
      ServiceComponentCode.ARRANGEMENT,
      ServiceComponentCode.TEMPORARY_STORAGE,
    ],
  ],
]);
