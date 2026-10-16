-- Existing meetings get 0 (no support cutoff); new meetings default to 18:00.
ALTER TABLE "meetings" ADD COLUMN "support_until" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ALTER COLUMN "support_until" SET DEFAULT 1080;
