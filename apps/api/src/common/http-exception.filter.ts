import { ItemError } from "@erp/core";
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { domainErrorFields } from "./domain-error.js";
import { reqIdToString } from "./req-id.js";

// One error shape everywhere — docs/07-API-RULES.md §4. `code` is the stable,
// machine-readable field the frontend switches on; `message` is a translation key
// once i18n exists (M3) — for now it is an English fallback description, never a
// leaked stack trace, SQL fragment, or internal id.
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (exception instanceof ItemError) exception = new HttpException({code: exception.code, message:exception.message}, HttpStatus.BAD_REQUEST);
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const { code: domainCode, lineNumber } = domainErrorFields(exception instanceof HttpException ? exception.getResponse() : undefined);

    const code =
      domainCode ??
      (exception instanceof HttpException
        ? exception.constructor.name.replace(/Exception$/, "").toUpperCase()
        : "INTERNAL_ERROR");

    const message =
      exception instanceof HttpException ? exception.message : "An unexpected error occurred";

    response.status(status).json({
      error: { code, message, details: lineNumber !== undefined ? [{ lineNumber }] : [] },
      correlationId: request.id !== undefined ? reqIdToString(request.id) : undefined,
    });
  }
}
