-- Existing meetings get 0 (no minimum); new meetings default to 10 words.
ALTER TABLE "meetings" ADD COLUMN "min_description_words" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ALTER COLUMN "min_description_words" SET DEFAULT 10;
