BEGIN;

CREATE TABLE "RiderFeeXenditCheckout" (
  "id" TEXT PRIMARY KEY,
  "riderId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amountCents" INTEGER NOT NULL CHECK ("amountCents" BETWEEN 100 AND 10000000),
  "providerSessionId" TEXT NOT NULL UNIQUE,
  "providerPaymentId" TEXT UNIQUE,
  "status" TEXT NOT NULL CHECK ("status" IN ('PENDING', 'PAID', 'EXPIRED')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "paidAt" TIMESTAMP(3),
  CHECK (("status" = 'PAID') = ("providerPaymentId" IS NOT NULL AND "paidAt" IS NOT NULL))
);
CREATE UNIQUE INDEX "RiderFeeXenditCheckout_open_rider"
  ON "RiderFeeXenditCheckout" ("riderId") WHERE "status" = 'PENDING';

-- Keep the rider runtime's ledger access read-only apart from verified Xendit
-- credits. The function derives both rider and amount from a stored checkout.
CREATE FUNCTION "creditRiderFeeXendit"(checkout_id TEXT, payment_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE checkout "RiderFeeXenditCheckout"%ROWTYPE;
BEGIN
  IF payment_id !~ '^py-[a-zA-Z0-9-]{1,80}$' OR payment_id IS NULL THEN
    RAISE EXCEPTION 'Invalid Xendit payment ID';
  END IF;
  SELECT * INTO checkout FROM "RiderFeeXenditCheckout" WHERE "id" = checkout_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF checkout."status" = 'PAID' THEN RETURN checkout."providerPaymentId" = payment_id; END IF;

  INSERT INTO "RiderFeeRemittance" ("id", "riderId", "amount", "reference", "recordedBy")
  VALUES ('xendit:' || payment_id, checkout."riderId", checkout."amountCents" / 100.0, 'XENDIT-' || payment_id, 'Xendit');
  UPDATE "RiderFeeXenditCheckout" SET "status" = 'PAID', "providerPaymentId" = payment_id, "paidAt" = CURRENT_TIMESTAMP
  WHERE "id" = checkout_id;
  RETURN TRUE;
END $$;

DO $$ BEGIN
  EXECUTE format('ALTER FUNCTION %I."creditRiderFeeXendit"(TEXT, TEXT) SET search_path TO pg_catalog, %I, pg_temp', current_schema(), current_schema());
  EXECUTE format('REVOKE ALL ON FUNCTION %I."creditRiderFeeXendit"(TEXT, TEXT) FROM PUBLIC', current_schema());
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_rider_runtime') THEN
    EXECUTE format('GRANT SELECT, INSERT ON TABLE %I."RiderFeeXenditCheckout" TO fetch_rider_runtime', current_schema());
    EXECUTE format('GRANT UPDATE ("status") ON TABLE %I."RiderFeeXenditCheckout" TO fetch_rider_runtime', current_schema());
    EXECUTE format('GRANT EXECUTE ON FUNCTION %I."creditRiderFeeXendit"(TEXT, TEXT) TO fetch_rider_runtime', current_schema());
  END IF;
END $$;

COMMIT;
