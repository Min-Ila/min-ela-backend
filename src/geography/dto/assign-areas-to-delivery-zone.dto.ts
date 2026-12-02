import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsInt,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
} from "class-validator";

export class AssignAreasToDeliveryZoneDto {
  @ApiProperty({
    type: [String],
    example: ["1", "2", "3"],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @ValidateBy(
    {
      name: "isPositiveBigintId",
      validator: {
        validate: (value: unknown) =>
          typeof value === "string" &&
          /^[1-9]\d{0,18}$/.test(value) &&
          BigInt(value) <= 9223372036854775807n,
        defaultMessage: () => "Each areaId must be a positive BIGINT string",
      },
    },
    { each: true },
  )
  areaIds!: string[];

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 1,
  })
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  deliveryZoneId!: number | null;
}
