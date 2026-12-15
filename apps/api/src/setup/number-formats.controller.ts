import { Body, ConflictException, Controller, Get, Param, Put } from "@nestjs/common";
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from "class-validator";
import { fiscalYearKeyFor, NumberFormatError, NumberFormatService, YEAR_STYLES, type YearStyle } from "@erp/core";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { PrismaService } from "../prisma/prisma.service.js";

class NumberFormatDto {
  @IsString() @MinLength(1) @MaxLength(10) prefix!: string;
  @IsOptional() @IsString() @MaxLength(10) branchCode?: string | null;
  @IsIn(YEAR_STYLES) yearStyle!: YearStyle;
  @IsInt() @Min(3) @Max(10) padding!: number;
}

@Controller("v1/company/number-formats")
export class NumberFormatsController {
  constructor(
    private readonly formats: NumberFormatService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermission("company", "read")
  async list(@CurrentUser() actor: CurrentUserPayload) {
    const fiscalYear = await fiscalYearKeyFor(this.prisma, actor.companyId, new Date());
    return { fiscalYear, formats: await this.formats.list(actor.companyId, fiscalYear) };
  }

  @Put(":documentType")
  @RequirePermission("company", "update")
  async set(@Param("documentType") documentType: string, @Body() dto: NumberFormatDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    try {
      await this.formats.set(documentType, { prefix: dto.prefix, branchCode: dto.branchCode ?? null, yearStyle: dto.yearStyle, padding: dto.padding }, actor, correlationId);
    } catch (error) {
      if (error instanceof NumberFormatError) throw new ConflictException({ code: error.code, message: error.message });
      throw error;
    }
    return { ok: true };
  }
}
