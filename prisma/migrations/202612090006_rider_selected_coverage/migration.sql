BEGIN;

ALTER TABLE "User" ADD COLUMN "riderCoverageAreas" TEXT[] NOT NULL DEFAULT ARRAY['lingayen']::text[];

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fetch_rider_runtime') THEN
    EXECUTE format('GRANT UPDATE ("riderCoverageAreas") ON TABLE %I."User" TO fetch_rider_runtime', current_schema());
  END IF;
END $$;

COMMIT;
