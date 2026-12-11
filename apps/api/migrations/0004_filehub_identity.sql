ALTER TABLE "users" ADD COLUMN "identity_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "identity_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_identity_id_unique" UNIQUE("identity_id");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_identity_id_unique" UNIQUE("identity_id");