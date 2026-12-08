-- How each document type's numbers read (WEAK-7). The sequence itself stays in document_number_series.
CREATE TABLE "document_number_formats" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "document_type" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "branch_code" TEXT,
  "year_style" TEXT NOT NULL,
  "padding" INTEGER NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "updated_by" TEXT,
  CONSTRAINT "document_number_formats_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "document_number_formats_year_style_check" CHECK ("year_style" IN ('FISCAL', 'YYYY', 'YY')),
  CONSTRAINT "document_number_formats_padding_check" CHECK ("padding" BETWEEN 3 AND 10)
);
CREATE UNIQUE INDEX "document_number_formats_company_id_document_type_key" ON "document_number_formats" ("company_id", "document_type");
GRANT SELECT, INSERT, UPDATE ON "document_number_formats" TO erp_app;
