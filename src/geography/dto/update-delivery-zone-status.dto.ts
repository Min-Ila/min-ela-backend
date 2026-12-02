import { ApiProperty } from "@nestjs/swagger";
import { IsBoolean } from "class-validator";

export class UpdateDeliveryZoneStatusDto {
  @ApiProperty({
    example: true,
    description: "Whether service is available within the delivery zone",
  })
  @IsBoolean()
  isServiceable!: boolean;
}
