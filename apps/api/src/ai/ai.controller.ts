import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { AttachmentError } from "@erp/core";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import type { Decision } from "@erp/ai";
import type { Request, Response } from "express";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { AiChatError, AiChatService, type ChatEvent } from "./ai-chat.service.js";
import { AiSettingsError, AiSettingsService } from "./ai-settings.service.js";
import { AiSettingsDto, DecideDto, DecideItemDto, ResumeDto, ReviseItemDto, SendMessageDto, UpdateConversationDto } from "./ai.dtos.js";
import { MAX_CHAT_FILE_BYTES } from "./ai-files.js";

export async function mapAiErrors<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    throw toHttp(error);
  }
}

function toHttp(error: unknown): unknown {
  if (error instanceof AiChatError || error instanceof AiSettingsError) {
    const body = { message: error.message, code: error.code, ...(error instanceof AiChatError && error.detail ? { detail: error.detail } : {}) };
    switch (error.code) {
      case "FORBIDDEN": return new ForbiddenException(body);
      case "CONVERSATION_NOT_FOUND":
      case "CHANGE_NOT_FOUND": return new NotFoundException(body);
      case "NOTHING_TO_DECIDE":
      case "DEPENDENCY_PENDING":
      case "CHANGE_STALE":
      case "RECOVERY_REQUIRED":
      case "TURN_RUNNING":
      case "VERSION_CONFLICT": return new ConflictException(body);
      case "LIMIT_REACHED":
      case "AUTO_MODE_OFF":
      case "DISABLED":
      case "NOT_CONFIGURED": return new UnprocessableEntityException(body);
      case "ENCRYPTION_KEY_MISSING": return new ServiceUnavailableException(body);
      default: return new BadRequestException(body);
    }
  }
  // A file the attachments store refused (type, size): the user can fix it, so it is a 400 with its code.
  if (error instanceof AttachmentError) return new BadRequestException({ message: error.message, code: error.code });
  return error;
}

// Server-Sent Events over a POST response: the browser reads it with fetch() + a stream reader.
// Errors before the stream starts are normal HTTP errors; errors after it starts are an "error" event.
async function stream(req: Request, res: Response, work: (emit: (e: ChatEvent) => void) => Promise<void>): Promise<void> {
  let started = false;
  const start = (): void => {
    if (started) return;
    started = true;
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    // nginx (docker/web.nginx.conf) must not buffer the stream.
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
  };
  // The client may go away (refresh, closed tab) — the turn keeps running on the server and is saved
  // as usual; we only stop writing to a dead socket. Stopping a turn is an explicit POST .../stop.
  let gone = false;
  res.on("close", () => { if (!res.writableEnded) gone = true; });
  const emit = (e: ChatEvent): void => {
    if (gone) return;
    start();
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`);
  };
  void req;
  try {
    await work(emit);
    start();
    res.end();
  } catch (error) {
    if (!started) {
      const http = toHttp(error);
      const status = http instanceof Error && "getStatus" in http && typeof http.getStatus === "function" ? (http.getStatus as () => number)() : 500;
      const body = http instanceof Error && "getResponse" in http && typeof http.getResponse === "function" ? (http.getResponse as () => unknown)() : { code: "INTERNAL" };
      res.status(status).json(body);
      return;
    }
    emit({ type: "error", code: error instanceof AiChatError || error instanceof AiSettingsError ? error.code : "INTERNAL" });
    res.end();
  }
}

@Controller("v1/ai")
export class AiController {
  constructor(
    private readonly chat: AiChatService,
    private readonly settings: AiSettingsService,
  ) {}

  // ─── Chat ───
  @Post("messages")
  @RequirePermission("ai_assistant", "use")
  async send(@Body() dto: SendMessageDto, @CurrentUser() actor: CurrentUserPayload, @Req() req: Request, @Res() res: Response): Promise<void> {
    await stream(req, res, (emit) =>
      this.chat.send(actor, { clientMessageId: dto.clientMessageId, text: dto.text, mode: dto.mode, locale: dto.locale, conversationId: dto.conversationId, page: dto.page }, emit),
    );
  }

  // The same as POST messages, with one document attached (multipart: "payload" = the JSON body, "file" = the file).
  @Post("messages/file")
  @RequirePermission("ai_assistant", "use")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_CHAT_FILE_BYTES, files: 1 } }))
  async sendWithFile(
    @Body("payload") payload: string | undefined,
    @UploadedFile() file: { readonly originalname: string; readonly buffer: Buffer } | undefined,
    @CurrentUser() actor: CurrentUserPayload,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload ?? "");
    } catch {
      throw new BadRequestException({ code: "INVALID_PAYLOAD" });
    }
    const dto = plainToInstance(SendMessageDto, parsed);
    if (!file || (await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).length > 0) throw new BadRequestException({ code: "INVALID_PAYLOAD" });
    // multer decodes the name as Latin-1; browsers send UTF-8 (an Arabic name would otherwise be garbled).
    const name = Buffer.from(file.originalname, "latin1").toString("utf8");
    await stream(req, res, (emit) =>
      this.chat.send(actor, { clientMessageId: dto.clientMessageId, text: dto.text, mode: dto.mode, locale: dto.locale, conversationId: dto.conversationId, page: dto.page, file: { name, bytes: new Uint8Array(file.buffer) } }, emit),
    );
  }

  @Post("conversations/:id/decisions")
  @RequirePermission("ai_assistant", "interact")
  async decide(@Param("id") id: string, @Body() dto: DecideDto, @CurrentUser() actor: CurrentUserPayload, @Req() req: Request, @Res() res: Response): Promise<void> {
    const decisions: Record<string, Decision> = {};
    for (const [key, value] of Object.entries(dto.decisions)) {
      if (!/^c\d{1,4}$/.test(key) || (value !== "approve" && value !== "reject")) throw new BadRequestException({ code: "INVALID_DECISION" });
      decisions[key] = value;
    }
    await stream(req, res, (emit) => this.chat.decide(actor, { conversationId: id, decisions, versions: dto.versions, edits: dto.edits, locale: dto.locale }, emit));
  }

  // Edit a card that still waits: the form (schema + values), then the corrected values.
  @Get("conversations/:id/items/:key/form")
  @RequirePermission("ai_assistant", "interact")
  itemForm(@Param("id") id: string, @Param("key") key: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.itemForm(actor, id, key));
  }

  // One card decided from the notification dialog: a plain JSON answer, no streamed model reply.
  @Post("conversations/:id/items/:key/decision")
  @RequirePermission("ai_assistant", "interact")
  decideItem(@Param("id") id: string, @Param("key") key: string, @Body() dto: DecideItemDto, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.decideOne(actor, { conversationId: id, key, decision: dto.decision, revision: dto.revision, locale: dto.locale }));
  }

  @Put("conversations/:id/items/:key")
  @RequirePermission("ai_assistant", "interact")
  reviseItem(@Param("id") id: string, @Param("key") key: string, @Body() dto: ReviseItemDto, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.reviseItem(actor, id, key, dto.args, dto.locale, dto.revision));
  }

  @Post("conversations/:id/resume")
  @RequirePermission("ai_assistant", "use")
  async resume(@Param("id") id: string, @Body() dto: ResumeDto, @CurrentUser() actor: CurrentUserPayload, @Req() req: Request, @Res() res: Response): Promise<void> {
    await stream(req, res, (emit) => this.chat.resume(actor, id, dto.locale, emit));
  }

  @Post("conversations/:id/recheck")
  @RequirePermission("ai_assistant", "interact")
  recheck(@Param("id") id: string, @Body() dto: ResumeDto, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.recheck(actor, id, dto.locale));
  }

  @Get("conversations")
  @RequirePermission("ai_assistant", "use")
  list(@CurrentUser() actor: CurrentUserPayload, @Query("archived") archived?: string, @Query("before") before?: string) {
    return mapAiErrors(this.chat.list(actor, archived === "true", before));
  }

  @Get("conversations/:id")
  @RequirePermission("ai_assistant", "use")
  get(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): ReturnType<AiChatService["get"]> {
    return mapAiErrors(this.chat.get(actor, id));
  }

  @Patch("conversations/:id")
  @RequirePermission("ai_assistant", "use")
  @HttpCode(204)
  update(@Param("id") id: string, @Body() dto: UpdateConversationDto, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.update(actor, id, dto));
  }

  // Stops a running turn. A closed tab does not stop one; only this does.
  @Post("conversations/:id/stop")
  @RequirePermission("ai_assistant", "use")
  @HttpCode(200)
  stop(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.stop(actor, id));
  }

  @Delete("conversations/:id")
  @RequirePermission("ai_assistant", "use")
  @HttpCode(204)
  remove(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.chat.remove(actor, id));
  }

  // What the current user may do — the UI shows only the modes that will work.
  // Cards and changes that came in through the user's MCP tokens (polled by the notification bell).
  @Get("mcp-activity")
  @RequirePermission("ai_assistant", "use")
  mcpActivity(@CurrentUser() actor: CurrentUserPayload) {
    return this.chat.mcpActivity(actor);
  }

  @Get("me")
  @RequirePermission("ai_assistant", "use")
  async me(@CurrentUser() actor: CurrentUserPayload) {
    const view = await this.settings.view(actor.companyId);
    const usage = await this.chat.monthUsage(actor.companyId, actor.id);
    // visible: false only when an admin switched the assistant off for the company (Settings → AI
    // assistant); not yet configured still shows it, so the admin is pointed to the settings page.
    const visible = !(view.source === "database" && !view.enabled);
    return { configured: view.source !== "none" && view.enabled, visible, autoModeEnabled: view.autoModeEnabled, provider: view.provider, model: view.model, usage };
  }

  // ─── Settings (admin) ───
  @Get("settings")
  @RequirePermission("ai_settings", "manage")
  async getSettings(@CurrentUser() actor: CurrentUserPayload) {
    const [view, company] = await Promise.all([this.settings.view(actor.companyId), this.chat.monthUsage(actor.companyId)]);
    return { ...view, usage: company };
  }

  @Put("settings")
  @RequirePermission("ai_settings", "manage")
  putSettings(@Body() dto: AiSettingsDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string) {
    return mapAiErrors(this.settings.update(dto, actor, correlationId));
  }

  @Post("settings/test")
  @HttpCode(200)
  @RequirePermission("ai_settings", "manage")
  test(@Body() dto: AiSettingsDto, @CurrentUser() actor: CurrentUserPayload) {
    return mapAiErrors(this.settings.test(actor.companyId, dto));
  }
}
