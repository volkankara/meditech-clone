CREATE TYPE "public"."attendance_state" AS ENUM('present', 'leave', 'sick', 'absent', 'rest');--> statement-breakpoint
CREATE TYPE "public"."sgk_record_state" AS ENUM('registered', 'unregistered', 'pending');--> statement-breakpoint
CREATE TABLE "attendance_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"attendance_id" integer NOT NULL,
	"centre" varchar(100) NOT NULL,
	"minutes" integer NOT NULL,
	CONSTRAINT "allocation_centre_uq" UNIQUE("attendance_id","centre"),
	CONSTRAINT "allocation_minutes_check" CHECK ("attendance_allocations"."minutes" between 1 and 1440)
);
--> statement-breakpoint
CREATE TABLE "employee_assignments" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_id" integer NOT NULL,
	"unit" varchar(120) NOT NULL,
	"duty" varchar(200) NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"entered_by" integer NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" integer,
	CONSTRAINT "assignment_date_order" CHECK ("employee_assignments"."end_date" >= "employee_assignments"."start_date")
);
--> statement-breakpoint
CREATE TABLE "attendances" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_id" integer NOT NULL,
	"day" date NOT NULL,
	"status" "attendance_state" NOT NULL,
	"minutes" integer NOT NULL,
	"note" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" integer NOT NULL,
	CONSTRAINT "attendance_person_day_uq" UNIQUE("employee_id","day"),
	CONSTRAINT "attendance_minutes_check" CHECK ("attendances"."minutes" between 0 and 1440 and ("attendances"."status" = 'present') = ("attendances"."minutes" > 0))
);
--> statement-breakpoint
CREATE TABLE "hr_blacklist" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL,
	"reference" varchar(80) NOT NULL,
	"reason" text NOT NULL,
	"since" date NOT NULL,
	"entered_by" integer NOT NULL,
	"lifted_at" timestamp with time zone,
	"lift_note" text,
	"lifted_by" integer
);
--> statement-breakpoint
CREATE TABLE "sgk_checks" (
	"id" serial PRIMARY KEY NOT NULL,
	"employee_id" integer NOT NULL,
	"status" "sgk_record_state" NOT NULL,
	"checked_on" date NOT NULL,
	"reference" varchar(120) NOT NULL,
	"entered_by" integer NOT NULL,
	CONSTRAINT "sgk_check_reference_uq" UNIQUE("employee_id","reference")
);
--> statement-breakpoint
CREATE TABLE "document_deliveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" integer NOT NULL,
	"version" integer NOT NULL,
	"recipient_id" integer NOT NULL,
	"sender_id" integer NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"note" text NOT NULL,
	CONSTRAINT "doc_delivery_recipient_uq" UNIQUE("document_id","version","recipient_id")
);
--> statement-breakpoint
CREATE TABLE "online_archive" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" varchar(180) NOT NULL,
	"url" text NOT NULL,
	"category_id" integer NOT NULL,
	"owner_id" integer NOT NULL,
	"access" "document_access" NOT NULL,
	"department_id" integer,
	CONSTRAINT "online_department_scope" CHECK (("online_archive"."access" = 'department') = ("online_archive"."department_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "document_signatures" (
	"id" serial PRIMARY KEY NOT NULL,
	"document_id" integer NOT NULL,
	"version" integer NOT NULL,
	"cms" "bytea" NOT NULL,
	"signer" text NOT NULL,
	"fingerprint" varchar(95) NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" integer NOT NULL,
	CONSTRAINT "doc_signature_cert_uq" UNIQUE("document_id","version","fingerprint")
);
--> statement-breakpoint
ALTER TABLE "attendance_allocations" ADD CONSTRAINT "attendance_allocations_attendance_id_attendances_id_fk" FOREIGN KEY ("attendance_id") REFERENCES "public"."attendances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_blacklist" ADD CONSTRAINT "hr_blacklist_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_blacklist" ADD CONSTRAINT "hr_blacklist_lifted_by_users_id_fk" FOREIGN KEY ("lifted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgk_checks" ADD CONSTRAINT "sgk_checks_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgk_checks" ADD CONSTRAINT "sgk_checks_entered_by_users_id_fk" FOREIGN KEY ("entered_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_deliveries" ADD CONSTRAINT "document_deliveries_recipient_id_users_id_fk" FOREIGN KEY ("recipient_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_deliveries" ADD CONSTRAINT "document_deliveries_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_deliveries" ADD CONSTRAINT "document_deliveries_document_id_version_document_versions_document_id_version_fk" FOREIGN KEY ("document_id","version") REFERENCES "public"."document_versions"("document_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_archive" ADD CONSTRAINT "online_archive_category_id_document_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."document_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_archive" ADD CONSTRAINT "online_archive_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_archive" ADD CONSTRAINT "online_archive_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_signatures" ADD CONSTRAINT "document_signatures_document_id_version_document_versions_document_id_version_fk" FOREIGN KEY ("document_id","version") REFERENCES "public"."document_versions"("document_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_employee_idx" ON "employee_assignments" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "attendance_day_idx" ON "attendances" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "blacklist_active_reference_uq" ON "hr_blacklist" USING btree (lower("reference")) WHERE "hr_blacklist"."lifted_at" is null;--> statement-breakpoint
CREATE INDEX "sgk_check_date_idx" ON "sgk_checks" USING btree ("checked_on");--> statement-breakpoint
CREATE INDEX "online_owner_idx" ON "online_archive" USING btree ("owner_id");