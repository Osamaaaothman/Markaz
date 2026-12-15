import type { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "@erp/core";
import {
  EmailDeliveryError,
  redactAddress,
  type EmailAttachment,
  type EmailMessage,
  type EmailTransport,
} from "../notifications/email-transport.js";

export class InvoiceEmailError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

// Sends a posted invoice (PDF, plus the e-invoice XML when the company issues them) and records the outcome on
// the document. "ACCEPTED" means the provider took it, not that it reached the inbox.
export class SalesInvoiceEmailService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly transport: EmailTransport,
  ) {}

  // The XML that may be given to the buyer: the authority's cleared copy, or the signed one once reported.
  // REVIEW: a simplified invoice that is signed but not yet reported is refused here; confirm whether it may be
  // emailed within the reporting window.
  async xmlAttachment(
    companyId: string,
    invoiceId: string,
    number: string,
  ): Promise<EmailAttachment | null> {
    const record = await this.prisma.zatcaInvoiceRecord.findFirst({
      where: { salesInvoiceId: invoiceId, companyId },
      select: { status: true, signedXml: true, clearedXml: true, reportedAt: true },
    });
    if (!record) return null;
    const warnings = record.status === "ACCEPTED_WITH_WARNINGS";
    const reported = record.status === "REPORTED" || (warnings && record.reportedAt != null);
    const xml = reported
      ? record.signedXml
      : record.status === "CLEARED" || warnings
        ? record.clearedXml
        : null;
    if (!xml) throw new InvoiceEmailError(409, "INVOICE_NOT_ACCEPTED");
    return {
      filename: `${number}.xml`,
      content: Buffer.from(xml, "utf8"),
      contentType: "application/xml",
    };
  }

  async history(companyId: string, invoiceId: string) {
    await this.requireInvoice(companyId, invoiceId);
    const rows = await this.prisma.salesInvoiceEmailAttempt.findMany({
      where: { companyId, salesInvoiceId: invoiceId },
      orderBy: { id: "desc" },
      take: 20,
      select: {
        provider: true,
        providerId: true,
        id: true,
        recipient: true,
        status: true,
        errorCode: true,
        createdAt: true,
        checkedAt: true,
      },
    });
    return rows.map(({ provider, providerId, ...attempt }) => ({
      ...attempt,
      trackingAvailable:
        provider === "resend" && Boolean(providerId) && typeof this.transport.deliveryStatus === "function",
    }));
  }

  async send(
    invoiceId: string,
    input: { to: string; language: string },
    actor: { id: string; companyId: string },
    correlationId: string,
    requestKey: string,
    prepare: () => Promise<EmailMessage>,
  ): Promise<{ attemptId: string; status: string }> {
    await this.requireInvoice(actor.companyId, invoiceId);
    const id = newId();
    const created = await this.prisma.salesInvoiceEmailAttempt.createMany({
      data: [
        {
          id,
          companyId: actor.companyId,
          salesInvoiceId: invoiceId,
          requestKey,
          recipient: input.to,
          language: input.language,
          status: "SENDING",
          createdBy: actor.id,
        },
      ],
      skipDuplicates: true,
    });
    // The same request twice never sends twice.
    if (created.count === 0) throw new InvoiceEmailError(409, "EMAIL_ATTEMPT_EXISTS");

    const finish = async (
      status: string,
      extra: { errorCode?: string; provider?: string; providerId?: string | null },
    ): Promise<void> => {
      await this.prisma.salesInvoiceEmailAttempt.update({
        where: { id, companyId: actor.companyId },
        data: { status, ...extra },
      });
      await new PrismaAuditLogger(this.prisma).log({
        actorId: actor.id,
        action: `sales_invoice.email_${status.toLowerCase()}`,
        entityType: "SalesInvoice",
        entityId: invoiceId,
        after: {
          attemptId: id,
          to: redactAddress(input.to),
          ...(extra.errorCode ? { code: extra.errorCode } : {}),
        },
        correlationId,
      });
    };

    let providerStarted = false;
    try {
      if (this.transport.configured === false) throw new EmailDeliveryError("EMAIL_NOT_CONFIGURED");
      const message = await prepare();
      providerStarted = true;
      const receipt = await this.transport.send({ ...message, idempotencyKey: id });
      await finish("ACCEPTED", {
        provider: receipt?.provider ?? "smtp",
        providerId: receipt?.id ?? null,
      });
      return { attemptId: id, status: "ACCEPTED" };
    } catch (error) {
      const uncertain =
        providerStarted &&
        (!(error instanceof EmailDeliveryError) || error.code === "EMAIL_DELIVERY_UNCERTAIN");
      const code = uncertain
        ? "EMAIL_DELIVERY_UNCERTAIN"
        : error instanceof InvoiceEmailError || error instanceof EmailDeliveryError
          ? error.code
          : "EMAIL_DELIVERY_FAILED";
      await finish(uncertain ? "UNKNOWN" : "FAILED", { errorCode: code });
      throw new InvoiceEmailError(error instanceof InvoiceEmailError ? error.status : 503, code);
    }
  }

  // Asks the provider what became of the message (bounce, delivery). Only Resend can answer.
  async refresh(
    companyId: string,
    invoiceId: string,
    attemptId: string,
  ): Promise<{ status: string; trackingAvailable: boolean }> {
    const row = await this.prisma.salesInvoiceEmailAttempt.findFirst({
      where: { id: attemptId, companyId, salesInvoiceId: invoiceId },
    });
    if (!row) throw new InvoiceEmailError(404, "EMAIL_NOT_FOUND");
    if (row.provider !== "resend" || !row.providerId || !this.transport.deliveryStatus)
      return { status: row.status, trackingAvailable: false };
    const observed = await this.transport.deliveryStatus(row.providerId);
    if (!observed) throw new InvoiceEmailError(503, "EMAIL_STATUS_UNAVAILABLE");
    // A bounce or complaint is never overwritten by a later, weaker answer.
    const frozen = ["BOUNCED", "COMPLAINED", "FAILED"];
    if (!frozen.includes(observed)) frozen.push("DELIVERED");
    const where = { id: attemptId, companyId, salesInvoiceId: invoiceId };
    await this.prisma.salesInvoiceEmailAttempt.updateMany({
      where: { ...where, status: { notIn: frozen } },
      data: { status: observed, checkedAt: new Date() },
    });
    const current = await this.prisma.salesInvoiceEmailAttempt.findFirstOrThrow({
      where,
      select: { status: true },
    });
    return { status: current.status, trackingAvailable: true };
  }

  private async requireInvoice(companyId: string, invoiceId: string): Promise<void> {
    if (
      !(await this.prisma.salesInvoice.findFirst({
        where: { id: invoiceId, companyId, voidRecord: { is: null } },
        select: { id: true },
      }))
    ) {
      throw new InvoiceEmailError(404, "EMAIL_NOT_FOUND");
    }
  }
}
