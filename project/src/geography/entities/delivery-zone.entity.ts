import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Check,
} from 'typeorm';

@Entity('delivery_zones')
@Check('CHK_delivery_zones_name', "btrim(name) <> ''")
export class DeliveryZone {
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
    name: 'is_serviceable',
    type: 'boolean',
    default: false,
    nullable: false,
  })
  isServiceable!: boolean;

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
