// @RequiresAddon("moyasar") on every add-on endpoint: the server-side gate, never the UI alone.
// Reads stay open when the licence has expired; anything that could call the vendor does not.
import { applyDecorators, ForbiddenException, Inject, Injectable, SetMetadata, UseGuards, type CanActivate, type ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import type { AddonPlatform } from "./addon-platform.js";
import { ADDON_PLATFORM } from "./addons.tokens.js";

export const REQUIRED_ADDON = "requiredAddon";

@Injectable()
export class AddonGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ADDON_PLATFORM) private readonly platform: AddonPlatform,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const key = this.reflector.getAllAndOverride<string | undefined>(REQUIRED_ADDON, [context.getHandler(), context.getClass()]);
    if (!key) return true;
    const entitlementKey = this.platform.registry.find(key)?.manifest.entitlementKey;
    const state = entitlementKey ? await this.platform.entitlements.state(entitlementKey) : "NOT_ENTITLED";
    if (state === "NOT_ENTITLED") throw new ForbiddenException({ code: "ADDON_NOT_ENTITLED", message: "this add-on is not part of the licence" });
    const method = context.switchToHttp().getRequest<Request>().method;
    if (state === "READ_ONLY" && method !== "GET" && method !== "HEAD") {
      throw new ForbiddenException({ code: "ADDON_READ_ONLY", message: "the add-on licence has expired" });
    }
    return true;
  }
}

export const RequiresAddon = (addonKey: string) => applyDecorators(SetMetadata(REQUIRED_ADDON, addonKey), UseGuards(AddonGuard));
