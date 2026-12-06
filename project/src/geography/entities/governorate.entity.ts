import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Check,
} from 'typeorm';

@Entity('governorates')
@Check('CHK_governorates_name', "btrim(name) <> ''")
@Check('CHK_governorates_code', "code ~ '^SY-[A-Z]{2}$'")
export class Governorate {
  @PrimaryGeneratedColumn('identity', {
    type: 'integer',
  })
  id!: number;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
    nullable: false,
  })
  name!: string;

  @Column({
    type: 'varchar',
    length: 5,
    unique: true,
    nullable: false,
  })
  code!: string;

  @Column({
    name: 'is_active',
    type: 'boolean',
    default: false,
    nullable: false,
  })
  isActive!: boolean;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  createdAt!: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'NOW()',
  })
  updatedAt!: Date;
}
