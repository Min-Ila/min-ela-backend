import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Check,
  Index,
  JoinColumn,
  ManyToOne,
} from 'typeorm';
import type { Relation } from 'typeorm';

import { FileEntity } from '../../files/entities/file.entity.js';

@Entity('services')
@Check(
  'chk_services_slug',
  `"slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
)
@Check(
  'chk_services_display_order',
  '"display_order" >= 0',
)
@Index('idx_services_image_file_id', ['imageFileId'])
export class Service {
  @PrimaryGeneratedColumn('identity', {
    type: 'integer',
  })
  id: number;

  @Column({
    name: 'name_ar',
    type: 'varchar',
    length: 150,
  })
  nameAr: string;

  @Column({
    name: 'name_en',
    type: 'varchar',
    length: 150,
  })
  nameEn: string;

  @Column({
    type: 'text',
  })
  description: string;

  @Column({
    type: 'varchar',
    length: 150,
    unique: true,
    update: false,
  })
  slug: string;

  @Column({
    name: 'display_order',
    type: 'integer',
  })
  displayOrder: number;

  @Column({
    name: 'image_file_id',
    type: 'uuid',
    nullable: true,
  })
  imageFileId: string | null;

  @ManyToOne(() => FileEntity, {
    nullable: true,
    onDelete: 'RESTRICT',
    onUpdate: 'RESTRICT',
  })
  @JoinColumn({ name: 'image_file_id' })
  imageFile: Relation<FileEntity> | null;

  @Column({
    name: 'is_active',
    type: 'boolean',
    default: false,
  })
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
