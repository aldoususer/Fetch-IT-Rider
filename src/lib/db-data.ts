import type { Prisma, RiderProfile, RiderPresence } from "@prisma/client";

// Keep the existing API shape while the database stores separate rider records.
export const riderSelect = {
  id: true, name: true, phone: true,
  // Booking participants never expose a rider's current global location.
  // Customers receive only the latest location recorded for their own booking.
  riderProfile: true,
  _count: { select: { reviewsAsRider: true } },
} as const satisfies Prisma.UserSelect;

type RiderData = { _count?: { reviewsAsRider: number }; riderProfile?: RiderProfile | null; riderPresence?: RiderPresence | null };
export function riderView<T extends RiderData>(user: T) {
  const { riderProfile, riderPresence, _count, ...account } = user;
  return {
    ...account,
    vehicleClass: riderProfile?.vehicleClass ?? null,
    vehiclePlate: riderProfile?.vehiclePlate ?? null,
    rating: riderProfile?.rating ?? 5,
    ratingCount: _count?.reviewsAsRider ?? 0,
    totalDeliveries: riderProfile?.totalDeliveries ?? 0,
    isOnline: riderPresence?.isOnline ?? false,
    lat: riderPresence?.lat ?? null, lng: riderPresence?.lng ?? null,
    locationAt: riderPresence?.locationAt ?? null,
  };
}

// Never send authentication identities or password hashes to a client.
export function publicUser(user: RiderData & { id: string; name: string; email: string; role: string; phone: string | null }) {
  return riderView({ id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone,
    riderProfile: user.riderProfile, riderPresence: user.riderPresence });
}

type Money = number | Prisma.Decimal;
type BookingData = { receiptEmailQueuedAt?: Date | null; receiptEmailedAt?: Date | null; receiptEmailLeaseUntil?: Date | null; receiptEmailAttempts?: number; receiptEmailNextAttemptAt?: Date; excludedRiderIds?: string[]; baseFare?: Money; totalFare?: Money; surgeMultiplier?: Money; customerPaidAmount?: Money | null; riderReceivedAmount?: Money | null; demoCommission?: Money | null; demoRiderEarnings?: Money | null; rider?: (RiderData & { id?: string; name: string; phone: string | null }) | null;
  rewardDiscount?: Money;
  liveLocation?: { lat: number; lng: number; createdAt: Date } | null;
  deliveryProofs?: { id: string; bookingId: string; proofType: string; photoUrl: string | null }[] };
export function bookingView<T extends BookingData>(booking: T) {
  const { liveLocation, excludedRiderIds: _excludedRiderIds, receiptEmailQueuedAt: _receiptEmailQueuedAt, receiptEmailedAt: _receiptEmailedAt, receiptEmailLeaseUntil: _receiptEmailLeaseUntil, receiptEmailAttempts: _receiptEmailAttempts, receiptEmailNextAttemptAt: _receiptEmailNextAttemptAt, ...rest } = booking;
  return {
    ...rest,
    // Participant APIs keep signature/OTP details, but saved photos are staff-only.
    ...(booking.deliveryProofs !== undefined ? { hasDeliveryPhoto: booking.deliveryProofs.some(proof => proof.proofType === "PHOTO" && !!proof.photoUrl), deliveryProofs: booking.deliveryProofs.filter(proof => proof.proofType !== "PHOTO") } : {}),
    ...(booking.demoCommission !== undefined ? { demoCommission: booking.demoCommission === null ? null : Number(booking.demoCommission) } : {}),
    ...(booking.demoRiderEarnings !== undefined ? { demoRiderEarnings: booking.demoRiderEarnings === null ? null : Number(booking.demoRiderEarnings) } : {}),
    ...(booking.customerPaidAmount !== undefined ? { customerPaidAmount: booking.customerPaidAmount === null ? null : Number(booking.customerPaidAmount) } : {}),
    ...(booking.riderReceivedAmount !== undefined ? { riderReceivedAmount: booking.riderReceivedAmount === null ? null : Number(booking.riderReceivedAmount) } : {}),
    ...(booking.baseFare !== undefined ? { baseFare: Number(booking.baseFare) } : {}),
    ...(booking.totalFare !== undefined ? { totalFare: Number(booking.totalFare) } : {}),
    ...(booking.rewardDiscount !== undefined ? { rewardDiscount: Number(booking.rewardDiscount) } : {}),
    ...(booking.surgeMultiplier !== undefined ? { surgeMultiplier: Number(booking.surgeMultiplier) } : {}),
    ...(booking.rider !== undefined ? { rider: booking.rider ? riderView(booking.rider) : null } : {}),
    ...(liveLocation !== undefined ? { trackingUpdates: liveLocation ? [liveLocation] : [] } : {}),
  };
}
