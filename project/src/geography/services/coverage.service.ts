import { Injectable } from '@nestjs/common';
import type { Area } from '../entities/area.entity.js';

@Injectable()
export class CoverageService {
  isCovered(area: Pick<Area, 'governorate' | 'deliveryZone'>): boolean {
    return (
      area.governorate.isActive && area.deliveryZone?.isServiceable === true
    );
  }
}
