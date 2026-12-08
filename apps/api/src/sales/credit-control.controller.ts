import { Body, Controller, Get, NotFoundException, Param, Put, Query } from "@nestjs/common";
import { CreditControlService, CREDIT_CHECK_MODES, SalesError, type CreditCheckMode } from "@erp/core";
import { IsIn, IsInt, IsNotEmpty, IsString, Max, Min, ValidateIf } from "class-validator";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { IsDecimalString } from "../common/decimal-string.validator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";

class CreditPolicyDto {
  @IsIn(CREDIT_CHECK_MODES) mode!: CreditCheckMode;
  @ValidateIf((_: unknown, value: unknown) => value !== null) @IsInt() @Min(0) @Max(730) overdueDays!: number | null;
}

class PartyTermsDto {
  @ValidateIf((_: unknown, value: unknown) => value !== null) @IsDecimalString() creditLimit!: string | null;
  @ValidateIf((_: unknown, value: unknown) => value !== null) @IsInt() @Min(0) @Max(730) paymentTermDays!: number | null;
}

class CreditStatusQueryDto {
  @IsString() @IsNotEmpty() customerId!: string;
  @IsDecimalString() amount!: string;
}

@Controller("v1/credit-control")
export class CreditControlController {
  constructor(private readonly credit: CreditControlService) {}

  @Get()
  @RequirePermission("credit_control", "read")
  overview(@CurrentUser() actor: CurrentUserPayload) {
    return this.credit.overview(actor.companyId);
  }

  @Get("status")
  @RequirePermission("credit_control", "read")
  status(@CurrentUser() actor: CurrentUserPayload, @Query() query: CreditStatusQueryDto) {
    return this.credit.status(actor.companyId, query.customerId, query.amount);
  }

  @Put("policy")
  @RequirePermission("credit_control", "manage")
  async policy(@Body() dto: CreditPolicyDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    await this.credit.setPolicy(dto, actor, correlationId);
    return { ok: true };
  }

  @Put("parties/:id")
  @RequirePermission("credit_control", "manage")
  async party(@Param("id") id: string, @Body() dto: PartyTermsDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    try {
      await this.credit.setPartyTerms(id, dto, actor, correlationId);
    } catch (error) {
      if (error instanceof SalesError) throw new NotFoundException({ message: error.message, code: error.code });
      throw error;
    }
    return { ok: true };
  }
}
