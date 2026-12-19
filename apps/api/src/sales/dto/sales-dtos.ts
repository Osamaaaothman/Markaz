import { Type } from "class-transformer";
import { ArrayMinSize, IsArray, IsDateString, IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, Matches, ValidateIf, ValidateNested } from "class-validator";
import { IsDecimalString } from "../../common/decimal-string.validator.js";

// A line on a quotation or sales order: an item, or a free-text service line.
export class SalesLineDto {
  @IsOptional()
  @IsString()
  unitName?: string | null;

  @IsOptional()
  @IsString()
  itemId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsDecimalString({ positive: true })
  quantity!: string;

  @IsDecimalString()
  unitPrice!: string;

  @IsString()
  taxCodeId!: string;
}

export class CreateQuotationDto {
  @IsString()
  customerId!: string;

  @IsDateString()
  quotationDate!: string;

  @IsOptional()
  @IsDateString()
  validUntil?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesLineDto)
  lines!: SalesLineDto[];
}

export class QuotationSelectionDto {
  @IsString()
  @IsNotEmpty()
  quotationLineId!: string;

  @IsString()
  @Matches(/^\d{1,15}(\.\d{1,4})?$/)
  quantity!: string;
}

export class ConvertQuotationDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  creditOverrideReason?: string;

  // Omitted: everything still open on the quotation.
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => QuotationSelectionDto)
  lines?: QuotationSelectionDto[];

  @IsOptional()
  @IsDateString()
  orderDate?: string;
}

export class CreateSalesOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  creditOverrideReason?: string;

  @IsString()
  customerId!: string;

  @IsDateString()
  orderDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesLineDto)
  lines!: SalesLineDto[];
}

export class SalesInvoiceLineDto extends SalesLineDto {
  // Required with an item: the warehouse the goods leave.
  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsOptional()
  @IsString()
  salesOrderLineId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  goodsDeliveryNoteId?: string;

  @IsOptional()
  @IsString()
  revenueAccountId?: string;
}

export class CreateSalesInvoiceDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  creditOverrideReason?: string;

  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  actualDeliveryDate?: string;

  @IsString()
  customerId!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  goodsDeliveryNoteId?: string;

  @IsDateString()
  invoiceDate!: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SalesInvoiceLineDto)
  lines!: SalesInvoiceLineDto[];

  // Required only when the company has more than one active ZATCA issuing unit.
  @IsOptional()
  @IsString()
  egsUnitId?: string;

  // UNCL4461 payment means code for the ZATCA XML (10=cash, 42=bank transfer, 48=card).
  @IsOptional()
  @IsString()
  paymentMeansCode?: string;
}

export class CreditNoteLineDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  warehouseId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  originalLineId?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  description!: string;

  @IsDecimalString({ positive: true })
  quantity!: string;

  @IsDecimalString()
  unitPrice!: string;

  @IsString()
  taxCodeId!: string;

  @IsOptional()
  @IsString()
  revenueAccountId?: string;
}

export class CreateCreditNoteDto {
  @IsDateString()
  creditDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreditNoteLineDto)
  lines!: CreditNoteLineDto[];

  // Overrides the original invoice's issuing unit; usually omitted.
  @IsOptional()
  @IsString()
  egsUnitId?: string;

  // UNCL4461 payment means code for the ZATCA XML (10=cash, 42=bank transfer, 48=card).
  @IsOptional()
  @IsString()
  paymentMeansCode?: string;
}

export class DebitNoteLineDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  description!: string;

  @IsDecimalString({ positive: true })
  quantity!: string;

  @IsDecimalString()
  unitPrice!: string;

  @IsString()
  taxCodeId!: string;

  @IsOptional()
  @IsString()
  revenueAccountId?: string;
}

export class CreateDebitNoteDto {
  @IsDateString()
  debitDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DebitNoteLineDto)
  lines!: DebitNoteLineDto[];

  // Overrides the original invoice's issuing unit; usually omitted.
  @IsOptional()
  @IsString()
  egsUnitId?: string;

  // UNCL4461 payment means code for the ZATCA XML (10=cash, 42=bank transfer, 48=card).
  @IsOptional()
  @IsString()
  paymentMeansCode?: string;
}

export class QuotationsQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsIn(["OPEN", "CONVERTED", "REJECTED", "CANCELLED"])
  status?: "OPEN" | "CONVERTED" | "REJECTED" | "CANCELLED";
}

export class SalesOrdersQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsIn(["OPEN", "PARTIALLY_INVOICED", "INVOICED", "CANCELLED"])
  status?: "OPEN" | "PARTIALLY_INVOICED" | "INVOICED" | "CANCELLED";

  @IsOptional()
  @IsString()
  customerId?: string;
}

export class GoodsDeliveryNoteLineDto {
  @IsString()
  salesOrderLineId!: string;

  @IsDecimalString({ positive: true })
  quantity!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;
}

export class CreateGoodsDeliveryNoteDto {
  @IsString()
  salesOrderId!: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  warehouseId?: string;

  @IsDateString()
  deliveryDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  driverName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  receiverName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => GoodsDeliveryNoteLineDto)
  lines!: GoodsDeliveryNoteLineDto[];
}

export class GoodsDeliveryNotesQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  salesOrderId?: string;
}

export class SalesInvoicesQueryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  goodsDeliveryNoteId?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsIn(["INVOICE", "CREDIT_NOTE", "DEBIT_NOTE"])
  documentType?: "INVOICE" | "CREDIT_NOTE" | "DEBIT_NOTE";
}

export class QuotationEmailPreviewDto {
  @IsIn(["en", "ar"])
  language!: "en" | "ar";
}

export class SendQuotationEmailDto {
  @MaxLength(200)
  @IsEmail()
  to!: string;

  @IsIn(["en", "ar"])
  language!: "en" | "ar";
}

export class VoidRejectedInvoiceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
