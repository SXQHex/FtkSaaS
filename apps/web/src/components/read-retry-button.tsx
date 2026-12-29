import { RepeatIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";

/** Okunamayan satırın sonundaki tek yineleme düğmesi; yalnız verilen okumayı yineler. */
export function ReadRetryButton({
  isDisabled,
  onPress,
}: {
  isDisabled?: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-destructive"
      aria-label={t(($) => $.people.retry)}
      isDisabled={isDisabled}
      onPress={onPress}
    >
      <RepeatIcon />
    </Button>
  );
}
