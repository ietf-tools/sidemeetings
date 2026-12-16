ALTER TABLE "rooms" ADD COLUMN "is_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "passcode" varchar(255);--> statement-breakpoint
CREATE INDEX "rooms_meeting_id_slug_idx" ON "rooms" USING btree ("meeting_id","slug");