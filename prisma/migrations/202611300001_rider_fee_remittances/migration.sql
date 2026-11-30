BEGIN;

CREATE TABLE "RiderFeeRemittance" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "riderId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "amount" DECIMAL(12,2) NOT NULL,
  "reference" TEXT,
  "reversesId" TEXT REFERENCES "RiderFeeRemittance"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "reason" TEXT,
  "recordedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RiderFeeRemittance_entry_check" CHECK (
    ("amount" > 0 AND "reference" IS NOT NULL AND length("reference") BETWEEN 1 AND 100 AND "reversesId" IS NULL AND "reason" IS NULL)
    OR ("amount" < 0 AND "reference" IS NULL AND "reversesId" IS NOT NULL AND "reason" IS NOT NULL AND length("reason") BETWEEN 1 AND 500)
  )
);

CREATE UNIQUE INDEX "RiderFeeRemittance_riderId_reference_key" ON "RiderFeeRemittance"("riderId", "reference");
CREATE UNIQUE INDEX "RiderFeeRemittance_reversesId_key" ON "RiderFeeRemittance"("reversesId");
CREATE INDEX "RiderFeeRemittance_riderId_createdAt_id_idx" ON "RiderFeeRemittance"("riderId", "createdAt", "id");

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_rider_runtime') THEN
    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO fetch_rider_runtime', current_schema(), 'RiderFeeRemittance');
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_owner_runtime') THEN
    EXECUTE format('GRANT SELECT, INSERT ON TABLE %I.%I TO fetch_owner_runtime', current_schema(), 'RiderFeeRemittance');
  END IF;
END $$;

COMMIT;
