import { ApiProperty, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length, Matches } from 'class-validator';

import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import { UserStatus } from '../user-status.enum.js';
import type { UserEntity } from '../user.entity.js';

function normalizeName({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.trim().normalize('NFC') : value;
}

export class ProfileNames {
  @ApiProperty({ minLength: 1, maxLength: 100, example: 'Samir' })
  @Transform(normalizeName)
  @IsString()
  @Length(1, 100)
  @Matches(/^[^\p{Cc}\p{Cs}]+$/u)
  firstName!: string;

  @ApiProperty({ minLength: 1, maxLength: 100, example: 'Haddad' })
  @Transform(normalizeName)
  @IsString()
  @Length(1, 100)
  @Matches(/^[^\p{Cc}\p{Cs}]+$/u)
  lastName!: string;
}

export class UpdateProfileDto extends PartialType(ProfileNames, {
  skipNullProperties: false,
}) {}

class AccountRoleView {
  @ApiProperty({ example: 2 })
  id!: number;

  @ApiProperty({ enum: RoleCode, example: RoleCode.CUSTOMER })
  code!: RoleCode;

  @ApiProperty({ example: 'Customer' })
  name!: string;
}

export class MeView extends ProfileNames {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'email', example: 'samir@example.invalid' })
  email!: string;

  @ApiProperty({ example: '+963900000001' })
  phone!: string;

  @ApiProperty({ type: AccountRoleView })
  role!: AccountRoleView;

  @ApiProperty({ enum: UserStatus, example: UserStatus.ACTIVE })
  status!: UserStatus;
}

export class AccountPermissionView {
  @ApiProperty({ example: 'account.read' })
  permissionCode!: string;

  @ApiProperty({ enum: PermissionScope, example: PermissionScope.OWN })
  scope!: PermissionScope;
}

export function toMeView(user: UserEntity, names: ProfileNames = user): MeView {
  return {
    id: user.id,
    firstName: names.firstName,
    lastName: names.lastName,
    email: user.email,
    phone: user.phone,
    role: { id: user.role.id, code: user.role.code, name: user.role.name },
    status: user.status,
  };
}
