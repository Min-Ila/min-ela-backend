import { ElevatorType } from '../../geography/constants/address.enums.js';

export const floorTariffs = {
  [ElevatorType.NONE]: 'FLOOR_NONE',
  [ElevatorType.PASSENGER]: 'FLOOR_PASSENGER',
  [ElevatorType.FREIGHT]: 'FLOOR_FREIGHT',
} as const;

export interface FloorInput {
  readonly floorNo: number;
  readonly elevatorType: ElevatorType;
}

export interface FloorFacts extends FloorInput {
  readonly billableFloors: number;
}

export function readFloorFacts(
  input: FloorInput,
): FloorFacts | 'FLOOR_INVALID' | 'ELEVATOR_INVALID' {
  if (
    !input ||
    !Number.isInteger(input.floorNo) ||
    input.floorNo < -10 ||
    input.floorNo > 200
  ) {
    return 'FLOOR_INVALID';
  }
  if (
    typeof input.elevatorType !== 'string' ||
    !Object.hasOwn(floorTariffs, input.elevatorType)
  ) {
    return 'ELEVATOR_INVALID';
  }
  return {
    floorNo: input.floorNo,
    elevatorType: input.elevatorType,
    billableFloors: Math.abs(input.floorNo),
  };
}
