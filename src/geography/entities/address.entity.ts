import {
  Entity,
  PrimaryColumn,
  Column,
  ManyToOne,
  JoinColumn,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  Check,
} from "typeorm";

import { UserEntity } from "../../users/user.entity.js";
import { Area } from "./area.entity.js";

import { ElevatorType, PropertyType } from "../constants/address.enums.js";

@Entity("addresses")
@Index("IDX_addresses_user_id", ["userId"])
@Index("IDX_addresses_area_id", ["areaId"])
@Check("CHK_addresses_label", "btrim(label) <> ''")
@Check("CHK_addresses_address_line", "btrim(address_line) <> ''")
@Check("CHK_addresses_floor_no", "floor_no BETWEEN -10 AND 200")
@Check("CHK_addresses_latitude", "latitude BETWEEN -90 AND 90")
@Check("CHK_addresses_longitude", "longitude BETWEEN -180 AND 180")
@Check("CHK_addresses_building", "building IS NULL OR btrim(building) <> ''")
@Check(
  "CHK_addresses_access_notes",
  "access_notes IS NULL OR (btrim(access_notes) <> '' AND char_length(access_notes) <= 1000)",
)
export class Address {
  @PrimaryColumn({
    type: "uuid",
    default: () => "gen_random_uuid()",
  })
  id!: string;

  @Column({
    name: "user_id",
    type: "uuid",
  })
  userId!: string;

  @ManyToOne(() => UserEntity, {
    nullable: false,
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  @JoinColumn({
    name: "user_id",
  })
  user!: UserEntity;

  @Column({
    name: "area_id",
    type: "bigint",
  })
  areaId!: string;

  @ManyToOne(() => Area, {
    nullable: false,
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  @JoinColumn({
    name: "area_id",
  })
  area!: Area;

  @Column({
    type: "varchar",
    length: 50,
  })
  label!: string;

  @Column({
    name: "address_line",
    type: "varchar",
    length: 500,
  })
  addressLine!: string;

  @Column({
    type: "varchar",
    length: 100,
    nullable: true,
  })
  building!: string | null;

  @Column({
    name: "floor_no",
    type: "smallint",
  })
  floorNo!: number;

  @Column({
    name: "elevator_type",
    type: "enum",
    enum: ElevatorType,
    enumName: "address_elevator_type_enum",
  })
  elevatorType!: ElevatorType;

  @Column({
    name: "property_type",
    type: "enum",
    enum: PropertyType,
    enumName: "address_property_type_enum",
  })
  propertyType!: PropertyType;

  @Column({
    type: "numeric",
    precision: 9,
    scale: 6,
    transformer: {
      to: (value: number) => value,
      from: (value: string) => Number(value),
    },
  })
  latitude!: number;

  @Column({
    type: "numeric",
    precision: 9,
    scale: 6,
    transformer: {
      to: (value: number) => value,
      from: (value: string) => Number(value),
    },
  })
  longitude!: number;

  @Column({
    name: "access_notes",
    type: "text",
    nullable: true,
  })
  accessNotes!: string | null;

  @CreateDateColumn({
    name: "created_at",
    type: "timestamptz",
    default: () => "NOW()",
  })
  createdAt!: Date;

  @UpdateDateColumn({
    name: "updated_at",
    type: "timestamptz",
    default: () => "NOW()",
  })
  updatedAt!: Date;
}
