-- FA-7: automatic monthly depreciation. One settings row per company, and a log of what the job could not or did post.
CREATE TABLE "depreciation_settings" (
  "company_id" TEXT NOT NULL,
  "auto_enabled" BOOLEAN NOT NULL DEFAULT false,
  "day_of_month" INTEGER NOT NULL DEFAULT 1,
  "notify_email" TEXT,
  "notify_language" TEXT NOT NULL DEFAULT 'ar',
  "updated_by" TEXT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "depreciation_settings_pkey" PRIMARY KEY ("company_id"),
  CONSTRAINT "depreciation_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "depreciation_settings_day_check" CHECK ("day_of_month" BETWEEN 1 AND 28),
  CONSTRAINT "depreciation_settings_language_check" CHECK ("notify_language" IN ('ar', 'en'))
);

CREATE TABLE "depreciation_job_logs" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "period_year" INTEGER NOT NULL,
  "period_month" INTEGER NOT NULL,
  "outcome" TEXT NOT NULL,
  "run_id" TEXT,
  "error_code" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "depreciation_job_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "depreciation_job_logs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "depreciation_job_logs_outcome_check" CHECK ("outcome" IN ('POSTED', 'SKIPPED_LOCKED', 'STOPPED_REVERSED', 'FAILED'))
);
-- The job ticks many times a day: one row (and one notification) per month and outcome.
CREATE UNIQUE INDEX "depreciation_job_logs_once_key" ON "depreciation_job_logs"("company_id", "period_year", "period_month", "outcome");

GRANT SELECT, INSERT, UPDATE ON "depreciation_settings" TO erp_app;
GRANT SELECT, INSERT ON "depreciation_job_logs" TO erp_app;
