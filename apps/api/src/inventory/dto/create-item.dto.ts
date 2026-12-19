import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, ValidateNested } from "class-validator";
import { PackDto } from "./item-unit.dto.js";
import { IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { IsDecimalString } from "../../common/decimal-string.validator.js";

export class CreateItemDto {
  @IsOptional() @IsString() @MaxLength(100) groupId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(16) @ValidateNested({ each: true }) @Type(() => PackDto)
  units?: PackDto[];

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  nameAr?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  unit!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  unitCode?: string;

  @IsOptional()
  @IsDecimalString()
  reorderPoint?: string;
}
