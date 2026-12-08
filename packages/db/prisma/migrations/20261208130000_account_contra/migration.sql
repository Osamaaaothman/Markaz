-- Contra accounts (FA-1): additive. normal_balance is not changed; the flag only records which existing accounts
-- already carry the opposite side of their type.
ALTER TABLE "accounts" ADD COLUMN "is_contra" BOOLEAN NOT NULL DEFAULT false;

UPDATE "accounts" SET "is_contra" = true
 WHERE ("type" IN ('ASSET', 'EXPENSE') AND "normal_balance" = 'CREDIT')
    OR ("type" IN ('LIABILITY', 'EQUITY', 'REVENUE') AND "normal_balance" = 'DEBIT');
