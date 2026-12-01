import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

import { RoleCode } from './role-code.enum.js';

@Entity('roles')
@Check(
  'CHK_roles_code',
  `"code" IN (${Object.values(RoleCode)
    .map((code) => `'${code}'`)
    .join(', ')})`,
)
@Check('CHK_roles_name', `"name" ~ '[^[:space:]]'`)
export class RoleEntity {
  @PrimaryGeneratedColumn('identity')
  id!: number;

  @Column({
    type: 'varchar',
    length: 50,
    unique: true,
  })
  code!: RoleCode;

  @Column({
    type: 'varchar',
    length: 100,
    unique: true,
  })
  name!: string;
}
