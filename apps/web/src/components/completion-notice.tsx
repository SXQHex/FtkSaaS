import { useEffect, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { Spinner } from "@ftksaas/ui/components/spinner";
import { clearCompletionNotice, useCompletionNotice } from "../lib/completion-notice";

/** Kök düzende bir kez durur; `hidden`, oturum değişirken bildirimi siler. Yalnız gizleme kök düzendedir. */
export function CompletionNotice({ hidden }: { hidden: boolean }) {
  const notice = useCompletionNotice();
  useEffect(() => {
    if (hidden) clearCompletionNotice();
  }, [hidden]);
  return (
    // Canlı bölge sonuçtan önce var olur ve açık bir panel onu ekran okuyucudan gizlemez.
    <div aria-live="polite" aria-atomic="true" data-react-aria-top-layer="true">
      {notice && !hidden && (
        <p
          role="status"
          className="fixed bottom-6 left-1/2 z-40 max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md bg-primary px-4 py-2.5 text-sm leading-normal font-medium text-primary-foreground shadow-[0_0.5rem_1.5rem_oklch(0_0_0/20%)]"
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}

/** İşlem sürerken odağı koruyan, basılmayan ve dönen işaret gösteren düğme. */
export function PendingButton({
  pending,
  isDisabled,
  type,
  onPress,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "isPending"> & {
  pending: boolean;
  children: string;
}) {
  const { t } = useTranslation();
  return (
    // React Aria'nın isPending duyurusu kapanan düğmenin kimliğini açıkta bırakır (Axe ihlali).
    <Button
      {...props}
      type={pending ? "button" : type}
      aria-disabled={pending || undefined}
      isDisabled={isDisabled && !pending}
      onPress={pending ? undefined : onPress}
    >
      {pending && <Spinner />}
      {children}
      {pending && " "}
      {pending && <span className="sr-only">{t(($) => $.app.inProgress)}</span>}
    </Button>
  );
}
