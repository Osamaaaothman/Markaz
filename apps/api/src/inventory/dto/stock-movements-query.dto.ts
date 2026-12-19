import { IsDateString, IsIn, IsOptional, IsString, IsUUID } from "class-validator";

export class StockMovementsQueryDto {
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  itemId?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsOptional()
  @IsIn(["RECEIPT", "ISSUE", "COUNT_ADJUSTMENT", "RETURN", "COST_ADJUSTMENT"])
  movementType?: "RECEIPT" | "ISSUE" | "COUNT_ADJUSTMENT" | "RETURN" | "COST_ADJUSTMENT";

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
