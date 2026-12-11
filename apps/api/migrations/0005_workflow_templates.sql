CREATE TABLE "flow_designers" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"user_id" integer NOT NULL,
	"granted_by" integer NOT NULL,
	CONSTRAINT "flow_designers_organization_id_user_id_pk" PRIMARY KEY("organization_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flow_erp_units" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" varchar(200) NOT NULL,
	"active" boolean NOT NULL,
	"department_id" integer,
	CONSTRAINT "flow_erp_units_organization_id_id_pk" PRIMARY KEY("organization_id","id")
);
--> statement-breakpoint
CREATE TABLE "flow_events" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"actor_id" integer NOT NULL,
	"action" varchar(40) NOT NULL,
	"object" varchar(180) NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flow_group_members" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"group_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	CONSTRAINT "flow_group_members_organization_id_group_id_user_id_pk" PRIMARY KEY("organization_id","group_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "flow_groups" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "flow_publications" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"template_id" integer NOT NULL,
	"version" integer NOT NULL,
	"name" varchar(120) NOT NULL,
	"published_by" integer NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flow_publications_organization_id_template_id_version_pk" PRIMARY KEY("organization_id","template_id","version")
);
--> statement-breakpoint
CREATE TABLE "flow_steps" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"template_id" integer NOT NULL,
	"version" integer NOT NULL,
	"position" integer NOT NULL,
	"target_key" varchar(170) NOT NULL,
	"label" varchar(200) NOT NULL,
	CONSTRAINT "flow_steps_organization_id_template_id_version_position_pk" PRIMARY KEY("organization_id","template_id","version","position")
);
--> statement-breakpoint
CREATE TABLE "flow_templates" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL,
	"revision" integer NOT NULL,
	"version" integer NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"graph" jsonb NOT NULL,
	"updated_by" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flow_designers" ADD CONSTRAINT "flow_designers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_designers" ADD CONSTRAINT "flow_designers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_designers" ADD CONSTRAINT "flow_designers_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_erp_units" ADD CONSTRAINT "flow_erp_units_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_events" ADD CONSTRAINT "flow_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_events" ADD CONSTRAINT "flow_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_group_members" ADD CONSTRAINT "flow_group_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_group_members" ADD CONSTRAINT "flow_group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_groups" ADD CONSTRAINT "flow_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_publications" ADD CONSTRAINT "flow_publications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_publications" ADD CONSTRAINT "flow_publications_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_steps" ADD CONSTRAINT "flow_steps_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_templates" ADD CONSTRAINT "flow_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_templates" ADD CONSTRAINT "flow_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "flow_erp_mapping" ON "flow_erp_units" USING btree ("organization_id","department_id");--> statement-breakpoint
CREATE INDEX "flow_events_lookup" ON "flow_events" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "flow_member_lookup" ON "flow_group_members" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "flow_groups_name" ON "flow_groups" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "flow_groups_org_id" ON "flow_groups" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "flow_templates_name" ON "flow_templates" USING btree ("organization_id",lower("name")) WHERE not "flow_templates"."archived";--> statement-breakpoint
CREATE UNIQUE INDEX "flow_templates_org_id" ON "flow_templates" USING btree ("organization_id","id");
--> statement-breakpoint
ALTER TABLE flow_designers ADD FOREIGN KEY(organization_id,user_id) REFERENCES organization_members ON DELETE CASCADE;
ALTER TABLE flow_group_members ADD FOREIGN KEY(organization_id,group_id) REFERENCES flow_groups(organization_id,id) ON DELETE CASCADE;
ALTER TABLE flow_group_members ADD FOREIGN KEY(organization_id,user_id) REFERENCES organization_members ON DELETE CASCADE;
ALTER TABLE flow_erp_units ADD FOREIGN KEY(organization_id,department_id) REFERENCES departments(organization_id,id);
ALTER TABLE flow_publications ADD FOREIGN KEY(organization_id,template_id) REFERENCES flow_templates(organization_id,id);
ALTER TABLE flow_steps ADD FOREIGN KEY(organization_id,template_id,version) REFERENCES flow_publications;
ALTER TABLE flow_steps ADD CHECK(position BETWEEN 1 AND 64);
ALTER TABLE flow_templates ADD CHECK(revision > 0 AND version >= 0);
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['flow_designers','flow_groups','flow_group_members','flow_erp_units','flow_templates','flow_publications','flow_steps','flow_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tbl);
    EXECUTE format('CREATE POLICY organization_scope ON %I TO buray_portal_scoped USING (organization_id=current_setting(''portal.organization'')::integer) WITH CHECK (organization_id=current_setting(''portal.organization'')::integer)',tbl);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO buray_portal_scoped',tbl);
  END LOOP;
END $$;
GRANT UPDATE ON flow_templates,flow_erp_units,flow_groups TO buray_portal_scoped;
GRANT DELETE ON flow_designers,flow_group_members TO buray_portal_scoped;
GRANT USAGE ON SEQUENCE flow_events_id_seq,flow_groups_id_seq,flow_templates_id_seq TO buray_portal_scoped;
