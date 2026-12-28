CREATE TYPE "public"."account" AS ENUM('KAS', 'SIMPANAN_ANGGOTA', 'PENJUALAN', 'PEMBELIAN', 'BEBAN_OPERASIONAL');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('KASIR', 'BENDAHARA', 'KETUA');--> statement-breakpoint
CREATE TYPE "public"."transaction_type" AS ENUM('SALE', 'PURCHASE', 'SAVING_DEPOSIT', 'SAVING_WITHDRAWAL', 'EXPENSE', 'REVERSAL');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"data" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cooperatives" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "journal_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"transaction_id" uuid NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"account" "account" NOT NULL,
	"debit" integer NOT NULL,
	"credit" integer NOT NULL,
	"member_id" uuid,
	CONSTRAINT "jl_one_side" CHECK ("journal_lines"."debit" >= 0 AND "journal_lines"."credit" >= 0 AND ("journal_lines"."debit" = 0) <> ("journal_lines"."credit" = 0))
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"member_no" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"name" text NOT NULL,
	"unit" text NOT NULL,
	"sale_price" integer NOT NULL,
	"low_stock_at" integer DEFAULT 5 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_price_nonneg" CHECK ("products"."sale_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"transaction_id" uuid NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"qty_delta" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"server_seq" serial NOT NULL,
	"type" "transaction_type" NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"total" integer NOT NULL,
	"member_id" uuid,
	"note" text,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"reverses_id" uuid,
	CONSTRAINT "transactions_server_seq_unique" UNIQUE("server_seq"),
	CONSTRAINT "transactions_reverses_id_unique" UNIQUE("reverses_id"),
	CONSTRAINT "tx_total_nonneg" CHECK ("transactions"."total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cooperative_id" uuid NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"name" text NOT NULL,
	"role" "role" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_cooperative_id_cooperatives_id_fk" FOREIGN KEY ("cooperative_id") REFERENCES "public"."cooperatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_cooperative_id_cooperatives_id_fk" FOREIGN KEY ("cooperative_id") REFERENCES "public"."cooperatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_cooperative_id_cooperatives_id_fk" FOREIGN KEY ("cooperative_id") REFERENCES "public"."cooperatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_cooperative_id_cooperatives_id_fk" FOREIGN KEY ("cooperative_id") REFERENCES "public"."cooperatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_coop_created_idx" ON "audit_logs" USING btree ("cooperative_id","created_at");--> statement-breakpoint
CREATE INDEX "jl_coop_account_idx" ON "journal_lines" USING btree ("cooperative_id","account");--> statement-breakpoint
CREATE INDEX "jl_coop_member_idx" ON "journal_lines" USING btree ("cooperative_id","member_id");--> statement-breakpoint
CREATE INDEX "jl_tx_idx" ON "journal_lines" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "members_coop_no_uq" ON "members" USING btree ("cooperative_id","member_no");--> statement-breakpoint
CREATE INDEX "products_coop_idx" ON "products" USING btree ("cooperative_id");--> statement-breakpoint
CREATE INDEX "sm_coop_product_idx" ON "stock_movements" USING btree ("cooperative_id","product_id");--> statement-breakpoint
CREATE INDEX "sm_tx_idx" ON "stock_movements" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "tx_coop_seq_idx" ON "transactions" USING btree ("cooperative_id","server_seq");--> statement-breakpoint
CREATE INDEX "tx_coop_occurred_idx" ON "transactions" USING btree ("cooperative_id","occurred_at");--> statement-breakpoint
CREATE INDEX "users_coop_idx" ON "users" USING btree ("cooperative_id");