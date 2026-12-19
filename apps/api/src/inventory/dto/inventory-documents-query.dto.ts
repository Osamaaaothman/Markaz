import { IsDateString, IsIn, IsOptional, IsString, Matches, MaxLength } from "class-validator";

// The list query shared by goods receipts and stock issues: a page of the newest first, optionally for one warehouse.
export class InventoryDocumentsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  search?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  to?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;
}

export class InventoryDocumentsExportQueryDto extends InventoryDocumentsQueryDto {
  @IsIn(["xlsx", "pdf"])
  format!: "xlsx" | "pdf";

  @IsOptional()
  @IsIn(["ar", "en"])
  lang?: "ar" | "en";
}
