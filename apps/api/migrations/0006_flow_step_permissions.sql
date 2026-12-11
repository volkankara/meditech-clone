ALTER TABLE "flow_steps" ADD COLUMN "mode" varchar(8) DEFAULT 'ACK' NOT NULL;
--> statement-breakpoint
ALTER TABLE flow_steps ADD CONSTRAINT flow_step_valid_mode CHECK (mode IN ('ACK','VIEW','EDIT'));
