BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "RewardSku" AS ENUM ('MOTORCYCLE_DISCOUNT', 'TRICYCLE_DISCOUNT', 'CAR_DISCOUNT', 'STANDARD_RIDE');

CREATE TABLE "RewardVoucher" (
  "id" TEXT PRIMARY KEY,
  "customerId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "sku" "RewardSku" NOT NULL,
  "points" INTEGER NOT NULL CHECK (("sku" = 'STANDARD_RIDE' AND "points" = 20) OR ("sku" <> 'STANDARD_RIDE' AND "points" = 5)),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "RewardVoucher_customerId_createdAt_idx" ON "RewardVoucher"("customerId", "createdAt");

ALTER TABLE "Booking"
  ADD COLUMN "rewardStamps" INTEGER,
  ADD COLUMN "rewardDiscount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN "rewardVoucherId" TEXT REFERENCES "RewardVoucher"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Booking_reward_amount_check" CHECK (
    CASE
      WHEN "rewardStamps" IS NULL THEN "rewardDiscount" = 0 AND "rewardVoucherId" IS NULL
      WHEN "rewardStamps" = 5 THEN "paymentMethod" = 'CASH' AND "rewardDiscount" > 0 AND "rewardDiscount" < "totalFare"
      WHEN "rewardStamps" = 20 THEN "type" = 'RIDE' AND "paymentMethod" = 'CASH' AND "totalFare" > 0 AND "rewardDiscount" = "totalFare"
      ELSE FALSE
    END
  );
CREATE INDEX "Booking_rewardVoucherId_idx" ON "Booking"("rewardVoucherId");
CREATE UNIQUE INDEX "Booking_active_reward_voucher_key" ON "Booking"("rewardVoucherId")
  WHERE "rewardVoucherId" IS NOT NULL AND "status" <> 'CANCELLED' AND "paymentStatus" <> 'REFUNDED';

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_customer_runtime') THEN
    EXECUTE format('GRANT SELECT, INSERT ON TABLE %I.%I TO fetch_customer_runtime', current_schema(), 'RewardVoucher');
  END IF;
END $$;

COMMIT;
