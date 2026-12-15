// The one door to a card terminal. Today the till records the approval code typed from a standalone
// terminal; this port is where an integrated one plugs in (tasks/40-pos/BLOCKERS.md: NearPay).
export interface CardOutcome {
  approved: boolean;
  transactionId: string;
  approvalCode: string;
}

export interface CardTerminalPort {
  readonly provider: string;
  purchase(amount: string): Promise<CardOutcome>;
  refund(amount: string, originalTransactionId: string): Promise<CardOutcome>;
}

// The parts of NearPay's Web SDK used here, as published at
// docs.nearpay.io/sa/en/remote-integration/web-sdk. The SDK package is not installed (new dependency).
export interface NearPayJob {
  start(): Promise<unknown>;
}

export interface NearPayTerminal {
  purchase(request: { amount: number }): NearPayJob | Promise<NearPayJob>;
  refund(request: { amount: number; original_transaction_uuid: string }): NearPayJob | Promise<NearPayJob>;
}

// 100 = 1 SAR. Parsed from the decimal string, never multiplied as a float.
export function toHalalas(amount: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount);
  if (!match) throw new Error("Not a card amount");
  const halalas = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  if (halalas <= 0) throw new Error("Not a card amount");
  return halalas;
}

// REVIEW: the shape of a finished transaction is not published, so the caller must supply `readOutcome`,
// written and checked against the real sandbox. Nothing here guesses what "approved" looks like.
export function nearPayAdapter(terminal: NearPayTerminal, readOutcome: (result: unknown) => CardOutcome): CardTerminalPort {
  const finish = async (job: NearPayJob | Promise<NearPayJob>): Promise<CardOutcome> => readOutcome(await (await job).start());
  return {
    provider: "nearpay",
    purchase: (amount) => finish(terminal.purchase({ amount: toHalalas(amount) })),
    refund: (amount, originalTransactionId) =>
      finish(terminal.refund({ amount: toHalalas(amount), original_transaction_uuid: originalTransactionId })),
  };
}
