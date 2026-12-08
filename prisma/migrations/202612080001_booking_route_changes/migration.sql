CREATE TABLE "BookingRouteChange" (
  "id" TEXT PRIMARY KEY,
  "bookingId" TEXT NOT NULL REFERENCES "Booking"("id") ON DELETE CASCADE,
  "riderId" TEXT NOT NULL,
  "leg" TEXT NOT NULL CHECK ("leg" IN ('pickup', 'dropoff')),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'APPROVED', 'DECLINED', 'EXPIRED')),
  "previousFareCents" INTEGER NOT NULL,
  "fareCents" INTEGER NOT NULL,
  "previousDistanceKm" DOUBLE PRECISION NOT NULL,
  "distanceKm" DOUBLE PRECISION NOT NULL,
  "remainingMeters" INTEGER NOT NULL,
  "currentRoute" JSONB NOT NULL,
  "route" JSONB NOT NULL,
  "fareBreakdown" JSONB,
  "priorRouteId" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMP(3)
);

CREATE INDEX "BookingRouteChange_bookingId_leg_status_createdAt_idx"
  ON "BookingRouteChange" ("bookingId", "leg", "status", "createdAt");
CREATE UNIQUE INDEX "BookingRouteChange_one_pending"
  ON "BookingRouteChange" ("bookingId") WHERE "status" = 'PENDING';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_rider_runtime') THEN
    EXECUTE format('GRANT SELECT, INSERT ON TABLE %I."BookingRouteChange" TO fetch_rider_runtime', current_schema());
    EXECUTE format('GRANT UPDATE ("status", "decidedAt") ON TABLE %I."BookingRouteChange" TO fetch_rider_runtime', current_schema());
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_customer_runtime') THEN
    EXECUTE format('GRANT SELECT ON TABLE %I."BookingRouteChange" TO fetch_customer_runtime', current_schema());
    EXECUTE format('GRANT UPDATE ("status", "decidedAt") ON TABLE %I."BookingRouteChange" TO fetch_customer_runtime', current_schema());
    EXECUTE format('GRANT UPDATE ("totalFare", "fareBreakdown", "distanceKm", "updatedAt") ON TABLE %I."Booking" TO fetch_customer_runtime', current_schema());
  END IF;
END $$;
