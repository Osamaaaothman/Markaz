import { parseAmount, parseCamt053, parseCsvRows, parseDate, parseMt940, parseOfx } from "./statement-parsers.js";

describe("statement parsers", () => {
  it("reads amounts without float conversion", () => {
    expect(parseAmount("1,234.50")?.toFixed(4)).toBe("1234.5000");
    expect(parseAmount("(12.00)")?.toFixed(2)).toBe("-12.00");
    expect(parseAmount("12.5-")?.toFixed(2)).toBe("-12.50");
    expect(parseAmount("1.234,5", ",")?.toFixed(2)).toBe("1234.50");
    expect(parseAmount("١٥٠٫٢٥")?.toFixed(2)).toBe("150.25");
    expect(parseAmount("")).toBeNull();
    expect(() => parseAmount("abc")).toThrow("INVALID_AMOUNT");
  });

  it("reads dates in the chosen order and rejects impossible ones", () => {
    expect(parseDate("05/03/2026", "DMY")).toBe("2026-03-05");
    expect(parseDate("03/05/2026", "MDY")).toBe("2026-03-05");
    expect(parseDate("2026-03-05T00:00:00.000Z", "DMY")).toBe("2026-03-05");
    expect(() => parseDate("31/02/2026", "DMY")).toThrow("INVALID_DATE");
  });

  it("maps CSV debit/credit columns and derives balances from a newest-first export", () => {
    const parsed = parseCsvRows(
      [
        { Date: "03/01/2026", In: "", Out: "50.00", Text: "STC bill", Balance: "1,050.00" },
        { Date: "02/01/2026", In: "100.00", Out: "", Text: "Transfer", Balance: "1,100.00" },
      ],
      { date: "Date", dateOrder: "DMY", moneyIn: "In", moneyOut: "Out", description: "Text", balance: "Balance" },
    );
    expect(parsed.lines.map((l) => l.amount)).toEqual(["-50.0000", "100.0000"]);
    expect(parsed.openingBalance).toBe("1000.0000");
    expect(parsed.closingBalance).toBe("1050.0000");
  });

  it("parses MT940", () => {
    const parsed = parseMt940(
      [":20:STMT", ":25:SA0380000000608010167519", ":28C:1/1", ":60F:C260101SAR1000,00", ":61:2601020102C250,50NTRFINV-77//BANK1", ":86:Payment from customer", "second line", ":61:260103D50,NCHGNONREF", ":86:Bank fee", ":62F:C260103SAR1200,50", "-"].join("\r\n"),
    );
    expect(parsed).toEqual({
      openingBalance: "1000.0000",
      closingBalance: "1200.5000",
      lines: [
        { date: "2026-01-02", amount: "250.5000", description: "Payment from customer second line", reference: "INV-77" },
        { date: "2026-01-03", amount: "-50.0000", description: "Bank fee", reference: null },
      ],
    });
  });

  it("parses OFX SGML", () => {
    const parsed = parseOfx(
      "<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT\n<DTPOSTED>20260105120000\n<TRNAMT>-75.25\n<FITID>F1\n<NAME>STC &amp; Co\n</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>500.00\n<DTASOF>20260131</LEDGERBAL></OFX>",
    );
    expect(parsed.lines).toEqual([{ date: "2026-01-05", amount: "-75.2500", description: "STC & Co", reference: "F1" }]);
    expect(parsed.closingBalance).toBe("500.0000");
  });

  it("parses CAMT.053 and refuses a DTD", () => {
    const xml = `<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
      <Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="SAR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
      <Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="SAR">40.00</Amt><CdtDbtInd>CRDT</CdtDbtInd></Bal>
      <Ntry><Amt Ccy="SAR">30.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts><BookgDt><Dt>2026-01-07</Dt></BookgDt>
      <NtryDtls><TxDtls><Refs><EndToEndId>E2E-1</EndToEndId></Refs><RmtInf><Ustrd>Invoice 12</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>
    </Stmt></BkToCstmrStmt></Document>`;
    expect(parseCamt053(xml)).toEqual({
      openingBalance: "10.0000",
      closingBalance: "40.0000",
      lines: [{ date: "2026-01-07", amount: "30.0000", description: "Invoice 12", reference: "E2E-1" }],
    });
    expect(() => parseCamt053('<!DOCTYPE x [<!ENTITY a "b">]><Document/>')).toThrow("INVALID_FILE");
  });
});
