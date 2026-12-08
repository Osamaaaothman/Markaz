import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { copyToClipboard } from "../../shared/lib/copy-to-clipboard";
import { useFeedbackStore } from "../../shared/lib/feedback-store";
import { useWebhookUrl } from "./use-addons";

export function WebhookUrl({ connectionId }: { readonly connectionId: string }): React.JSX.Element | null {
  const { t } = useTranslation("addons");
  const notify = useFeedbackStore((state) => state.notify);
  const { data: url } = useWebhookUrl(connectionId);
  if (!url) return null;
  const copy = async () => {
    await copyToClipboard(url);
    notify({ severity: "success", key: "addons:feedback.copied" });
  };
  return (
    <div className="addons-webhook">
      <span>{t("inbound.webhookUrl")}</span>
      <code dir="ltr">{url}</code>
      <Button label={t("actions.copy")} icon="pi pi-copy" outlined size="small" onClick={() => void copy()} />
    </div>
  );
}
