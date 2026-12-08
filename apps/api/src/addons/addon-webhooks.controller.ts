// Public vendor webhooks. No session: the secret URL token plus the vendor signature authenticate.
// The request only stores the event; the worker processes it.
import { Controller, Get, Header, HttpCode, HttpException, HttpStatus, Inject, NotFoundException, Param, PayloadTooLargeException, Post, Req, UnauthorizedException, type RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { Public } from "../auth/public.decorator.js";
import { mapAddonErrors } from "./addon-errors.js";
import type { AddonPlatform } from "./addon-platform.js";
import { ADDON_PLATFORM } from "./addons.tokens.js";
import { FixedWindowLimiter } from "./rate-limit.js";

export const MAX_WEBHOOK_BYTES = 64 * 1024;

function flat(source: object): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(source).map(([key, value]) => [key.toLowerCase(), typeof value === "string" ? value : Array.isArray(value) ? String(value[0]) : undefined]),
  );
}

@Controller("v1/hooks")
export class AddonWebhooksController {
  private readonly limiter = new FixedWindowLimiter(300, 60_000);

  constructor(@Inject(ADDON_PLATFORM) private readonly platform: AddonPlatform) {}

  private guard(request: Request, connectionId: string): void {
    if (!this.limiter.allow(request.ip ?? "unknown")) throw new HttpException("too many requests", HttpStatus.TOO_MANY_REQUESTS);
    if (!/^[0-9a-f-]{36}$/i.test(connectionId)) throw new NotFoundException();
  }

  @Get(":addonKey/:connectionId/:token")
  @Public()
  @Header("Content-Type", "text/plain")
  async challenge(@Param("addonKey") addonKey: string, @Param("connectionId") connectionId: string, @Param("token") token: string, @Req() request: Request): Promise<string> {
    this.guard(request, connectionId);
    const answer = await mapAddonErrors(this.platform.inbound.challenge(addonKey, connectionId, token, flat(request.query)));
    if (answer === null) throw new UnauthorizedException();
    return answer;
  }

  @Post(":addonKey/:connectionId/:token")
  @Public()
  @HttpCode(200)
  async receive(@Param("addonKey") addonKey: string, @Param("connectionId") connectionId: string, @Param("token") token: string, @Req() request: RawBodyRequest<Request>): Promise<{ received: true }> {
    this.guard(request, connectionId);
    const rawBody = request.rawBody ?? Buffer.alloc(0);
    if (rawBody.length > MAX_WEBHOOK_BYTES) throw new PayloadTooLargeException();
    const result = await mapAddonErrors(this.platform.inbound.receive(addonKey, connectionId, token, { headers: flat(request.headers), query: flat(request.query), rawBody }));
    if (result === "REJECTED") throw new UnauthorizedException();
    return { received: true };
  }
}
