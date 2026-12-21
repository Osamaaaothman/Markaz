import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export class ItemGroupCountsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(["true", "false"])
  includeInactive?: "true" | "false";
}

export class ItemsQueryDto extends ItemGroupCountsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  groupId?: string;

  @IsOptional()
  @IsIn(["direct"])
  groupScope?: "direct";

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  recordId?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}
