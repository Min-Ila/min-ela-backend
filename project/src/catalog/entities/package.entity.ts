import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { FileEntity } from '../../files/entities/file.entity.js';
import { Service } from './service.entity.js';

export enum PackagePropertyCategory {
  HOME = 'HOME',
  OFFICE = 'OFFICE',
}

@Entity('packages')
@Unique('uq_packages_id_service_id', ['id', 'serviceId'])
@Index('idx_packages_service_display_order_id', [
  'serviceId',
  'displayOrder',
  'id',
])
@Index('idx_packages_image_file_id', ['imageFileId'])
@Check('chk_packages_code', `"code" ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'`)
@Check('chk_packages_name_ar', 'CHAR_LENGTH(BTRIM("name_ar")) > 0')
@Check('chk_packages_name_en', 'CHAR_LENGTH(BTRIM("name_en")) > 0')
@Check('chk_packages_description', 'CHAR_LENGTH(BTRIM("description")) > 0')
@Check(
  'chk_packages_area_range',
  `"min_area_m2" > 0 AND "min_area_m2" < 'Infinity'::numeric
   AND "max_area_m2" > 0 AND "max_area_m2" < 'Infinity'::numeric
   AND "max_area_m2" >= "min_area_m2"`,
)
@Check(
  'chk_packages_room_range',
  '"min_rooms" >= 0 AND "max_rooms" >= 0 AND "max_rooms" >= "min_rooms"',
)
@Check(
  'chk_packages_included_quantities',
  '"included_boxes" >= 0 AND "included_trips" >= 0 AND "included_rental_days" >= 0',
)
@Check('chk_packages_display_order', '"display_order" >= 0')
@Check('chk_packages_timestamps', '"updated_at" >= "created_at"')
export class Package {
  @PrimaryGeneratedColumn('identity', { type: 'integer' })
  id: number;

  @Column({ name: 'service_id', type: 'integer', update: false })
  serviceId: number;

  @ManyToOne(() => Service, {
    nullable: false,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'service_id' })
  service: Relation<Service>;

  @Column({ type: 'varchar', length: 50, unique: true, update: false })
  code: string;

  @Column({ name: 'name_ar', type: 'varchar', length: 150 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 150 })
  nameEn: string;

  @Column({ type: 'text' })
  description: string;

  @Column({
    name: 'property_category',
    type: 'enum',
    enum: PackagePropertyCategory,
    enumName: 'package_property_category_enum',
    nullable: true,
  })
  propertyCategory: PackagePropertyCategory | null;

  @Column({
    name: 'min_area_m2',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  minAreaM2: string | null;

  @Column({
    name: 'max_area_m2',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  maxAreaM2: string | null;

  @Column({ name: 'min_rooms', type: 'integer', nullable: true })
  minRooms: number | null;

  @Column({ name: 'max_rooms', type: 'integer', nullable: true })
  maxRooms: number | null;

  @Column({ name: 'inspection_required', type: 'boolean' })
  inspectionRequired: boolean;

  @Column({ name: 'included_boxes', type: 'integer' })
  includedBoxes: number;

  @Column({ name: 'included_trips', type: 'integer' })
  includedTrips: number;

  @Column({ name: 'included_rental_days', type: 'integer' })
  includedRentalDays: number;

  @Column({ name: 'includes_packing', type: 'boolean' })
  includesPacking: boolean;

  @Column({ name: 'includes_disassembly', type: 'boolean' })
  includesDisassembly: boolean;

  @Column({ name: 'includes_assembly', type: 'boolean' })
  includesAssembly: boolean;

  @Column({ name: 'includes_arrangement', type: 'boolean' })
  includesArrangement: boolean;

  @Column({ name: 'display_order', type: 'integer' })
  displayOrder: number;

  @Column({ name: 'image_file_id', type: 'uuid', nullable: true })
  imageFileId: string | null;

  @ManyToOne(() => FileEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'image_file_id' })
  imageFile: Relation<FileEntity> | null;

  @Column({ name: 'is_active', type: 'boolean', default: false })
  isActive: boolean;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'NOW()',
    update: false,
  })
  createdAt: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  updatedAt: Date;
}
