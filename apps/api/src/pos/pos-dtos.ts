import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { IsDecimalString } from "../common/decimal-string.validator.js";

export class ApprovalDto {
  @IsString()
  approverId!: string;

  @Matches(/^\d{4,8}$/)
  pin!: string;
}

export class CartLineDto {
  @IsString()
  @IsNotEmpty()
  itemId!: string;

  @IsDecimalString({ positive: true })
  quantity!: string;

  @IsOptional()
  @IsDecimalString()
  discountPercent?: string;

  @IsOptional()
  @IsDecimalString()
  unitPriceOverride?: string;
}

export class CartDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CartLineDto)
  lines!: CartLineDto[];

  @IsOptional()
  @IsDecimalString()
  invoiceDiscountPercent?: string;

  @IsOptional()
  @IsString()
  customerId?: string;
}

export class TenderDto {
  @IsIn(["CASH", "CARD"])
  method!: "CASH" | "CARD";

  @IsDecimalString({ positive: true })
  amount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  terminalProvider?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  terminalTransactionId?: string;
}

export class CheckoutDto extends CartDto {
  @IsString()
  sessionId!: string;

  @IsDecimalString()
  expectedPayable!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => TenderDto)
  tenders!: TenderDto[];

  @IsOptional()
  @IsDecimalString()
  cashReceived?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ApprovalDto)
  approval?: ApprovalDto;
}

export class ReturnLineDto {
  @IsString()
  originalLineId!: string;

  @IsDecimalString({ positive: true })
  quantity!: string;
}

export class ReturnDto {
  @IsString()
  sessionId!: string;

  @IsString()
  originalInvoiceId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineDto)
  lines!: ReturnLineDto[];

  @IsIn(["CASH", "CARD"])
  refundMethod!: "CASH" | "CARD";

  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;
}

export class OpenSessionDto {
  @IsString()
  registerId!: string;

  @IsDecimalString()
  openingFloat!: string;
}

export class CloseSessionDto {
  @IsDecimalString()
  countedCash!: string;

  @IsOptional()
  @IsDecimalString()
  countedCard?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsIn(["ar", "en"])
  language?: "ar" | "en";
}

export class MovementDto {
  @IsIn(["CASH_IN", "CASH_OUT", "DRAWER_OPEN"])
  kind!: "CASH_IN" | "CASH_OUT" | "DRAWER_OPEN";

  @IsOptional()
  @IsDecimalString()
  amount?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ApprovalDto)
  approval?: ApprovalDto;
}

export class RegisterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  nameAr?: string;

  @IsString()
  warehouseId!: string;

  @IsString()
  drawerAccountId!: string;

  @IsString()
  safeAccountId!: string;

  @IsOptional()
  @IsString()
  cardAccountId?: string;

  @IsString()
  walkInCustomerId!: string;

  @IsOptional()
  @IsString()
  egsUnitId?: string;

  @IsOptional()
  @IsDecimalString()
  maxDiscountPercent?: string;

  @IsOptional()
  @IsDecimalString()
  varianceNoteThreshold?: string;

  @IsOptional()
  @IsBoolean()
  blindClose?: boolean;

  @IsOptional()
  @IsIn([58, 80])
  receiptWidth?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  receiptHeader?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  receiptFooter?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  cashierIds?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ItemProfileDto {
  @IsDecimalString()
  price!: string;

  @IsBoolean()
  priceIncludesTax!: boolean;

  @IsString()
  taxCodeId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsBoolean()
  isFavourite?: boolean;

  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  barcodes!: string[];
}

export class PromotionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  nameAr?: string;

  @IsIn(["PERCENT", "AMOUNT", "BUY_X_GET_Y", "BUNDLE_PRICE"])
  kind!: "PERCENT" | "AMOUNT" | "BUY_X_GET_Y" | "BUNDLE_PRICE";

  @IsOptional()
  @IsString()
  itemId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @IsOptional()
  @IsDecimalString()
  value?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  buyQuantity?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  freeQuantity?: number;

  @IsOptional()
  @IsDateString()
  startsOn?: string;

  @IsOptional()
  @IsDateString()
  endsOn?: string;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  weekdays?: number[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1439)
  startMinute?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  endMinute?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class BarcodeRuleDto {
  @Matches(/^\d{1,4}$/)
  prefix!: string;

  @IsInt()
  @Min(1)
  @Max(10)
  itemDigits!: number;

  @IsInt()
  @Min(1)
  @Max(8)
  valueDigits!: number;

  @IsInt()
  @Min(0)
  @Max(4)
  decimals!: number;

  @IsIn(["WEIGHT", "PRICE"])
  value!: "WEIGHT" | "PRICE";
}

export class PosSettingsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => BarcodeRuleDto)
  barcodeRules!: BarcodeRuleDto[];

  @IsDecimalString()
  loyaltyPointsPerUnit!: string;

  @IsArray()
  @ArrayMaxSize(10)
  @IsEmail({}, { each: true })
  summaryEmails!: string[];
}

export class PinDto {
  @Matches(/^\d{4,8}$/)
  pin!: string;
}

export class QuickCustomerDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  phone!: string;
}

export class HoldDto {
  @IsString()
  registerId!: string;

  @IsString()
  @MaxLength(100)
  label!: string;

  @IsObject()
  cart!: Record<string, unknown>;
}

export class TransferRequestDto {
  @IsString()
  itemId!: string;

  @IsString()
  fromWarehouseId!: string;

  @IsString()
  toWarehouseId!: string;

  @IsDecimalString({ positive: true })
  quantity!: string;
}

export class TransferStatusDto {
  @IsIn(["DONE", "CANCELLED"])
  status!: "DONE" | "CANCELLED";
}
