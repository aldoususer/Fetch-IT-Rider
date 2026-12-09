BEGIN;

CREATE TABLE "RiderFeeOfferPauseRollout" (
  singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  active BOOLEAN NOT NULL DEFAULT false,
  "testRiderId" TEXT REFERENCES "User"(id) ON DELETE SET NULL
);
INSERT INTO "RiderFeeOfferPauseRollout" DEFAULT VALUES;

-- Offer workers need outstanding-fee inputs, never receipt or checkout records.
CREATE FUNCTION "readOverdueRiderFeeInputs"(rider_ids TEXT[], cutoff TIMESTAMP(3), include_test BOOLEAN)
RETURNS TABLE (
  "riderId" TEXT, id TEXT, type TEXT, "totalFare" DECIMAL, "fareBreakdown" JSONB,
  "rewardDiscount" DECIMAL, "rewardStamps" INTEGER, "customerPaidAmount" DECIMAL,
  "riderReceivedAmount" DECIMAL, "startedAt" TIMESTAMP(3), "paidCents" BIGINT, mode TEXT
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path FROM CURRENT AS $$
  SELECT b."riderId", b.id, b.type::text, b."totalFare", b."fareBreakdown",
    b."rewardDiscount", b."rewardStamps", b."customerPaidAmount", b."riderReceivedAmount",
    started."createdAt",
    (COALESCE(ledger.paid, 0) * 100)::bigint + COALESCE(test.paid, 0),
    CASE WHEN riders.test_mode THEN 'test' ELSE 'actual' END
  FROM (
    SELECT ids.id, COALESCE(include_test, ids.id = rollout."testRiderId", false) AS test_mode
    FROM (SELECT DISTINCT unnest(rider_ids) AS id) ids
    CROSS JOIN "RiderFeeOfferPauseRollout" rollout
    WHERE include_test IS NOT NULL OR rollout.active OR ids.id = rollout."testRiderId"
  ) riders
  JOIN "Booking" b ON b."riderId" = riders.id
  JOIN LATERAL (
    SELECT e."createdAt" FROM "BookingEvent" e
    WHERE e."bookingId" = b.id AND e."riderId" = b."riderId"
      AND e.action = 'STATUS_CHANGED' AND e."toStatus" = 'IN_TRANSIT' AND e."createdAt" <= cutoff
    ORDER BY e."createdAt" LIMIT 1
  ) started ON true
  LEFT JOIN (
    SELECT f."riderId", sum(f.amount) AS paid FROM "RiderFeeRemittance" f
    WHERE f."riderId" = ANY(rider_ids) GROUP BY f."riderId"
  ) ledger ON ledger."riderId" = riders.id
  LEFT JOIN (
    SELECT t."riderId", sum(t."amountCents") AS paid FROM "RiderFeeXenditTestCheckout" t
    WHERE t.status = 'PAID' AND t."riderId" = ANY(rider_ids) GROUP BY t."riderId"
  ) test ON riders.test_mode AND test."riderId" = riders.id
  WHERE b.status = 'DELIVERED' AND b."paymentMethod" = 'CASH' AND b."paymentStatus" = 'PAID'
    AND ((b."customerPaidAt" IS NOT NULL AND b."riderReceivedAt" IS NOT NULL)
      OR (b.type = 'RIDE' AND b."rewardStamps" = 20));
$$;

DO $$ DECLARE app_role TEXT; BEGIN
  EXECUTE format('ALTER FUNCTION %I."readOverdueRiderFeeInputs"(TEXT[], TIMESTAMP, BOOLEAN) SET search_path TO pg_catalog, %I, pg_temp', current_schema(), current_schema());
  EXECUTE format('REVOKE ALL ON FUNCTION %I."readOverdueRiderFeeInputs"(TEXT[], TIMESTAMP, BOOLEAN) FROM PUBLIC', current_schema());
  FOREACH app_role IN ARRAY ARRAY['fetch_customer_runtime', 'fetch_rider_runtime', 'fetch_staff_runtime', 'fetch_owner_runtime'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %I."readOverdueRiderFeeInputs"(TEXT[], TIMESTAMP, BOOLEAN) TO %I', current_schema(), app_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
