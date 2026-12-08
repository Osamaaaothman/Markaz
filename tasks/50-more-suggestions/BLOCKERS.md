# Decisions needed

## DECISION NEEDED — Real Saudi bank statement samples (NEXT-2)
What:     One real export per bank you want supported (CSV/XLSX, and OFX / MT940 / CAMT.053 if offered).
Why:      OFX, MT940 and CAMT.053 parsers follow the published formats only; banks deviate. Not verified on real files.
How:      Download a month's statement from online banking, mask account numbers and names, send the files.
Options:  A) Send samples — parsers get tested against them and added as fixtures.
          B) Ship CSV/XLSX only and hide the other formats.
          Recommendation: A, because accountants usually export Excel but MT940 is common for corporate banking.
Fallback: CSV/XLSX with column mapping works for any bank today.
Blocking: no
