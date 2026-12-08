import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength, ValidateNested } from "class-validator";
import { IsDecimalString } from "../common/decimal-string.validator.js";

export class CsvMappingDto {
  @IsString() @MaxLength(100) date!: string;
  @IsIn(["YMD", "DMY", "MDY"]) dateOrder!: "YMD" | "DMY" | "MDY";
  @IsOptional() @IsString() @MaxLength(100) amount?: string;
  @IsOptional() @IsString() @MaxLength(100) moneyIn?: string;
  @IsOptional() @IsString() @MaxLength(100) moneyOut?: string;
  @IsString() @MaxLength(100) description!: string;
  @IsOptional() @IsString() @MaxLength(100) reference?: string;
  @IsOptional() @IsString() @MaxLength(100) balance?: string;
  @IsOptional() @IsIn([".", ","]) decimalSeparator?: "." | ",";
}

export class ImportStatementDto {
  @IsString() @IsNotEmpty() accountId!: string;
  @IsString() @IsNotEmpty() @MaxLength(200) fileName!: string;
  @IsIn(["CSV", "OFX", "MT940", "CAMT053"]) format!: "CSV" | "OFX" | "MT940" | "CAMT053";
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsObject({ each: true }) rows?: Record<string, string>[];
  @IsOptional() @ValidateNested() @Type(() => CsvMappingDto) mapping?: CsvMappingDto;
  @IsOptional() @IsString() @MaxLength(900_000) content?: string;
  @IsOptional() @IsDecimalString() openingBalance?: string;
  @IsOptional() @IsDecimalString() closingBalance?: string;
}

export class AccountBodyDto {
  @IsString() @IsNotEmpty() accountId!: string;
}

export class MatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsString({ each: true }) journalEntryLineIds!: string[];
}

export class ClearedDto extends MatchDto {
  @IsString() @IsNotEmpty() accountId!: string;
  @IsBoolean() cleared!: boolean;
}

export class CreateBankEntryDto {
  @IsString() @IsNotEmpty() counterAccountId!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
}

export class CreateBankRuleDto {
  @IsString() @IsNotEmpty() @MaxLength(100) contains!: string;
  @IsIn(["IN", "OUT"]) direction!: "IN" | "OUT";
  @IsString() @IsNotEmpty() counterAccountId!: string;
}

export class LinesQueryDto {
  @IsString() @IsNotEmpty() accountId!: string;
  @IsOptional() @IsIn(["UNMATCHED", "MATCHED", "ALL"]) status?: "UNMATCHED" | "MATCHED" | "ALL";
  @IsOptional() @IsString() cursor?: string;
}

export class ReportQueryDto {
  @IsString() @IsNotEmpty() accountId!: string;
  @IsDateString() asOf!: string;
}
