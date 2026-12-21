import { useTranslation } from "react-i18next";
import { useRemaining } from "./audit-time";

export function PreviewCountdown({ until, onEnd }: { until: string; onEnd: () => void }) {
  const { t } = useTranslation();
  const { text } = useRemaining(until, onEnd);
  return t(($) => $.audit.previewLeft, { time: text });
}
