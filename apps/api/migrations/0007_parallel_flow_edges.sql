CREATE TABLE "flow_step_edges" (
	"organization_id" integer DEFAULT coalesce(nullif(current_setting('portal.organization', true), ''), '1')::integer NOT NULL,
	"template_id" integer NOT NULL,
	"version" integer NOT NULL,
	"from_position" integer NOT NULL,
	"to_position" integer NOT NULL,
	CONSTRAINT "flow_step_edges_organization_id_template_id_version_to_position_from_position_pk" PRIMARY KEY("organization_id","template_id","version","to_position","from_position"),
	CONSTRAINT "flow_edge_forward" CHECK ("flow_step_edges"."from_position"<"flow_step_edges"."to_position")
);
--> statement-breakpoint
ALTER TABLE "flow_step_edges" ADD CONSTRAINT "flow_step_edges_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_step_edges" ADD CONSTRAINT "flow_edge_from" FOREIGN KEY ("organization_id","template_id","version","from_position") REFERENCES "public"."flow_steps"("organization_id","template_id","version","position") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_step_edges" ADD CONSTRAINT "flow_edge_to" FOREIGN KEY ("organization_id","template_id","version","to_position") REFERENCES "public"."flow_steps"("organization_id","template_id","version","position") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
INSERT INTO flow_step_edges (organization_id,template_id,version,from_position,to_position)
SELECT organization_id,template_id,version,position-1,position FROM flow_steps WHERE position>1;
--> statement-breakpoint
ALTER TABLE flow_step_edges ENABLE ROW LEVEL SECURITY;
CREATE POLICY organization_scope ON flow_step_edges TO buray_portal_scoped
  USING (organization_id=current_setting('portal.organization')::integer)
  WITH CHECK (organization_id=current_setting('portal.organization')::integer);
GRANT SELECT, INSERT ON flow_step_edges TO buray_portal_scoped;
