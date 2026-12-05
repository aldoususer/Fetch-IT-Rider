BEGIN;

CREATE TABLE "RiderFeeXenditTestCheckout" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "riderId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amountCents" INTEGER NOT NULL CHECK ("amountCents" BETWEEN 100 AND 10000000),
  "providerSessionId" TEXT NOT NULL UNIQUE,
  "providerPaymentId" TEXT UNIQUE,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "paidAt" TIMESTAMP(3),
  CHECK (
    ("status" = 'PAID' AND "providerPaymentId" IS NOT NULL AND "paidAt" IS NOT NULL)
    OR ("status" IN ('PENDING', 'EXPIRED') AND "providerPaymentId" IS NULL AND "paidAt" IS NULL)
  )
);
CREATE INDEX "RiderFeeXenditTestCheckout_riderId_createdAt_id_idx"
  ON "RiderFeeXenditTestCheckout"("riderId", "createdAt", "id");
CREATE UNIQUE INDEX "RiderFeeXenditTestCheckout_one_pending"
  ON "RiderFeeXenditTestCheckout"("riderId") WHERE "status" = 'PENDING';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_rider_runtime') THEN
    EXECUTE format('GRANT SELECT, INSERT ON TABLE %I.%I TO fetch_rider_runtime', current_schema(), 'RiderFeeXenditTestCheckout');
    EXECUTE format('GRANT UPDATE ("status", "providerPaymentId", "paidAt") ON TABLE %I.%I TO fetch_rider_runtime', current_schema(), 'RiderFeeXenditTestCheckout');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_owner_runtime') THEN
    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO fetch_owner_runtime', current_schema(), 'RiderFeeXenditTestCheckout');
  END IF;
END $$;

COMMIT;
