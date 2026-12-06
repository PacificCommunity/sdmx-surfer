CREATE TABLE "agent_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"session_ref" text,
	"turn_ref" text,
	"kind" text NOT NULL,
	"tool" text,
	"endpoint" text,
	"dataflow" text,
	"outcome" text,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ms" integer
);
--> statement-breakpoint
CREATE INDEX "agent_events_kind_created_idx" ON "agent_events" USING btree ("kind","created_at");--> statement-breakpoint
CREATE INDEX "agent_events_dataflow_idx" ON "agent_events" USING btree ("endpoint","dataflow");--> statement-breakpoint
CREATE INDEX "agent_events_session_ref_idx" ON "agent_events" USING btree ("session_ref");