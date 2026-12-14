import { BedStatus } from "@/lib/constants";

export interface RoomSeedInput {
  roomNumber: string;
  floorNumber?: number;
  sharingType?: string;
  monthlyRent?: number;
  securityDeposit?: number;
  hasAttachedBath?: boolean;
  hasBalcony?: boolean;
  hasAirCondition?: boolean;
  bedCount: number;
}

const BED_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function formatBedLabel(index: number): string {
  return index < BED_LETTERS.length ? BED_LETTERS[index] : `B${index + 1}`;
}

/**
 * Normalizes a list of room inputs and throws a descriptive Error if room
 * numbers collide within the same property batch.
 */
export function validateUniqueRoomNumbers(rooms: RoomSeedInput[]): void {
  const seen = new Set<string>();
  for (const room of rooms) {
    const normalized = String(room.roomNumber || "").trim().toUpperCase();
    if (!normalized) {
      throw new Error("Every room must have a valid room number.");
    }
    if (seen.has(normalized)) {
      throw new Error(`Duplicate room number "${room.roomNumber.trim()}" in room configuration.`);
    }
    seen.add(normalized);
  }
}

/**
 * Creates rooms and their beds inside an active Prisma transaction (`tx`).
 * Shared between owner signup (`/api/auth/register`) and property creation
 * (`/api/properties`) so bed numbering and amenity flags stay identical.
 */
export async function createRoomsWithBeds(
  tx: {
    room: { create: (args: any) => Promise<{ id: string }> };
    bed: { createMany: (args: any) => Promise<unknown> };
  },
  propertyId: string,
  rooms: RoomSeedInput[],
  defaults: { startingRent: number; securityDeposit: number }
): Promise<void> {
  if (!Array.isArray(rooms) || rooms.length === 0) return;

  validateUniqueRoomNumbers(rooms);

  for (const roomConfig of rooms) {
    const rent =
      roomConfig.monthlyRent !== undefined &&
      roomConfig.monthlyRent !== null &&
      Number.isFinite(Number(roomConfig.monthlyRent))
        ? Number(roomConfig.monthlyRent)
        : defaults.startingRent;

    const deposit =
      roomConfig.securityDeposit !== undefined &&
      roomConfig.securityDeposit !== null &&
      Number.isFinite(Number(roomConfig.securityDeposit))
        ? Number(roomConfig.securityDeposit)
        : defaults.securityDeposit;

    const createdRoom = await tx.room.create({
      data: {
        propertyId,
        roomNumber: roomConfig.roomNumber.trim(),
        floorNumber: Math.max(0, Number(roomConfig.floorNumber) || 0),
        sharingType: roomConfig.sharingType || "DOUBLE",
        monthlyRent: rent,
        securityDeposit: deposit,
        hasAttachedBath: Boolean(roomConfig.hasAttachedBath),
        hasBalcony: Boolean(roomConfig.hasBalcony),
        hasAirCondition: Boolean(roomConfig.hasAirCondition),
        isActive: true,
      },
    });

    const bedCount = Math.min(8, Math.max(1, Math.floor(Number(roomConfig.bedCount) || 1)));
    await tx.bed.createMany({
      data: Array.from({ length: bedCount }).map((_, idx) => ({
        roomId: createdRoom.id,
        bedNumber: formatBedLabel(idx),
        status: BedStatus.AVAILABLE,
      })),
    });
  }
}
