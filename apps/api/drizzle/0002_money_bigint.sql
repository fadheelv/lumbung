ALTER TABLE "journal_lines" ALTER COLUMN "debit" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "journal_lines" ALTER COLUMN "credit" SET DATA TYPE bigint;--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "total" SET DATA TYPE bigint;