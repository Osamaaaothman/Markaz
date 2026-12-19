import { IsString, MaxLength, IsOptional, IsNotEmpty, Matches } from "class-validator";

export class PackDto {
  @IsString() @IsNotEmpty() @MaxLength(20) name!: string;
  @IsOptional() @IsString() @MaxLength(10) unitCode?: string | null;
  @IsString() @Matches(/^[1-9][0-9]{0,14}$/) ratio!: string;
  @IsOptional() @IsString() @Matches(/^[0-9]{1,15}(?:[.][0-9]{1,4})?$/) price?: string | null;
  @IsOptional() @IsString() @MaxLength(100) barcode?: string | null;
}

export class ItemGroupDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsOptional() @IsString() @MaxLength(100) parentId?: string | null;
}
