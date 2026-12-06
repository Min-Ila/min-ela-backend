import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Check,
} from 'typeorm';

@Entity('service_components')
@Check(
  'chk_service_components_code',
  `"code" ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'`,
)
@Check(
  'chk_service_components_name_ar',
  'CHAR_LENGTH(BTRIM("name_ar")) > 0',
)
@Check(
  'chk_service_components_name_en',
  'CHAR_LENGTH(BTRIM("name_en")) > 0',
)
@Check(
  'chk_service_components_description',
  'CHAR_LENGTH("description") BETWEEN 1 AND 2000',
)
@Check(
  'chk_service_components_timestamps',
  '"updated_at" >= "created_at"',
)
export class ServiceComponent {
  @PrimaryGeneratedColumn('identity', {
    type: 'integer',
  })
  id: number;

  @Column({
    type: 'varchar',
    length: 50,
    unique: true,
    update: false,
  })
  code: string;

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