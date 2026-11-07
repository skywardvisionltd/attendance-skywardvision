ALTER TABLE "qr_credentials" ADD COLUMN "token_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "qr_credentials" ADD COLUMN "token_ciphertext" text NOT NULL;--> statement-breakpoint
ALTER TABLE "qr_credentials" ADD COLUMN "token_iv" text NOT NULL;--> statement-breakpoint
ALTER TABLE "qr_credentials" ADD COLUMN "token_tag" text NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "qr_credentials_token_hash_unique" ON "qr_credentials" USING btree ("token_hash");