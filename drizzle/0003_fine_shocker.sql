CREATE TABLE "household_liked_menus" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"item_key" varchar(16) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"ingredients" jsonb NOT NULL,
	"steps" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "household_liked_menus" ADD CONSTRAINT "household_liked_menus_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "household_liked_menus_household_item_key" ON "household_liked_menus" USING btree ("household_id","item_key");