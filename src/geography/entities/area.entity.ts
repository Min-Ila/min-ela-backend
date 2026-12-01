import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Unique,
  Index,
  Check,
} from "typeorm";

import { Governorate } from "./governorate.entity.js";
import { DeliveryZone } from "./delivery-zone.entity.js";

@Entity("areas")
@Unique("UQ_areas_governorate_id_name", ["governorateId", "name"])
@Index("IDX_areas_delivery_zone_id", ["deliveryZoneId"])
@Check("CHK_areas_name", "btrim(name) <> ''")
@Check(
  "CHK_areas_google_place_id",
  "google_place_id IS NULL OR btrim(google_place_id) <> ''",
)
export class Area {
  @PrimaryGeneratedColumn("identity", {
    type: "bigint",
  })
  id!: string;

  @Column({
    name: "governorate_id",
    type: "integer",
    nullable: false,
  })
  governorateId!: number;

  @ManyToOne(() => Governorate, {
    nullable: false,
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  @JoinColumn({
    name: "governorate_id",
  })
  governorate!: Governorate;

  @Column({
    name: "delivery_zone_id",
    type: "integer",
    nullable: true,
  })
  deliveryZoneId!: number | null;

  @ManyToOne(() => DeliveryZone, {
    nullable: true,
    onDelete: "RESTRICT",
    onUpdate: "RESTRICT",
  })
  @JoinColumn({
    name: "delivery_zone_id",
  })
  deliveryZone!: DeliveryZone | null;

  @Column({
    type: "varchar",
    length: 100,
    nullable: false,
  })
  name!: string;

  @Column({
    name: "google_place_id",
    type: "text",
    unique: true,
    nullable: true,
  })
  googlePlaceId!: string | null;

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
