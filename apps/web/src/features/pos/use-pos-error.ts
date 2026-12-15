import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { posErrorCode } from "./pos-api";

// Runs an action and turns its failure into a translated sentence the cashier can act on.
export function usePosError(): { error: string | null; busy: boolean; clear: () => void; guard: (work: () => Promise<void>) => Promise<string | null> } {
  const { t } = useTranslation("pos");
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const guard = useCallback(async (work: () => Promise<void>): Promise<string | null> => {
    setCode(null);
    setBusy(true);
    try {
      await work();
      return null;
    } catch (caught) {
      const next = posErrorCode(caught);
      setCode(next);
      return next;
    } finally {
      setBusy(false);
    }
  }, []);

  const clear = useCallback(() => setCode(null), []);
  return { error: code === null ? null : t([`errors.${code}`, "errors.UNKNOWN"]), busy, clear, guard };
}
