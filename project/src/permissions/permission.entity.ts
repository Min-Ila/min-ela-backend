import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('permissions')
@Check(
  'CHK_permissions_code',
  `"code" ~ '^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+$'`,
)
@Check('CHK_permissions_name', `"name" ~ '[^[:space:]]'`)
export class PermissionEntity {
  @PrimaryGeneratedColumn('identity')
  id!: number;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  code!: string;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  name!: string;
}
