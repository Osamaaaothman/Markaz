import { useQuery } from "@tanstack/react-query";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { localizedName } from "../../shared/lib/localized-name";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { posApi, type PosContext, type RegisterContext } from "./pos-api";
import { SellScreen } from "./SellScreen";
import { usePosError } from "./use-pos-error";
import "./pos.css";

// Which till this browser is: chosen once, remembered on the device.
const DEVICE_KEY = "erp-pos-register";

function OpenShift({ register, onOpened }: { register: RegisterContext; onOpened: () => void }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [float, setFloat] = useState("");
  const { error, busy, guard } = usePosError();
  return (
    <form
      className="pos-form"
      onSubmit={(e) => {
        e.preventDefault();
        void guard(async () => {
          await posApi.openSession(register.id, float);
          onOpened();
        });
      }}
    >
      <label>
        {t("open.float")}
        <InputText inputMode="decimal" autoFocus value={float} onChange={(e) => setFloat(e.target.value)} />
      </label>
      {error && <p className="pos-error">{error}</p>}
      <Button type="submit" className="pos-primary" label={t("open.confirm")} loading={busy} disabled={float === ""} />
    </form>
  );
}

export function PosPage(): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const [registerId, setRegisterId] = useState(() => localStorage.getItem(DEVICE_KEY) ?? "");
  const context = useQuery<PosContext>({ queryKey: ["pos", "context"], queryFn: posApi.context });

  if (context.isPending) return <PageSkeleton />;
  if (context.isError) {
    return (
      <div className="pos-start">
        <p className="pos-error">{t("errors.UNKNOWN")}</p>
        <Button label={t("common.retry")} onClick={() => void context.refetch()} />
      </div>
    );
  }
  const data = context.data;
  const register = data.registers.find((r) => r.id === registerId) ?? (data.registers.length === 1 ? data.registers[0] : undefined);
  const choose = (id: string): void => {
    localStorage.setItem(DEVICE_KEY, id);
    setRegisterId(id);
  };
  const reload = (): void => void context.refetch();

  if (register?.session?.mine) {
    return <SellScreen key={register.session.id} context={data} register={register} sessionId={register.session.id} onSessionChange={reload} />;
  }

  return (
    <div className="pos-start">
      <h1>{t("title")}</h1>
      {data.registers.length === 0 && <p>{t("open.noRegisters")}</p>}
      <div className="pos-actions">
        {data.registers.map((r) => (
          <Button key={r.id} outlined={r.id !== register?.id} label={localizedName(r, i18n.language)} onClick={() => choose(r.id)} />
        ))}
      </div>
      {register?.session && <p className="pos-error">{t("open.taken", { number: register.session.number })}</p>}
      {register && !register.session && <OpenShift register={register} onOpened={reload} />}
      <div className="pos-actions">
        <Link to="/">{t("sell.exit")}</Link>
        {data.can.manage && <Link to="/pos-setup">{t("admin.title")}</Link>}
      </div>
    </div>
  );
}
