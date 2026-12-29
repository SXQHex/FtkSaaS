import { useEffect, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { Toaster } from "@ftksaas/ui/components/sonner";
import { Spinner } from "@ftksaas/ui/components/spinner";
import { clearCompletionNotice } from "../lib/completion-notice";

/** Kök düzende bir kez durur; `hidden`, oturum değişirken bildirimi siler. Yalnız gizleme kök düzendedir. */
export function CompletionNotice({ hidden }: { hidden: boolean }) {
  useEffect(() => {
    if (hidden) clearCompletionNotice();
  }, [hidden]);
  if (hidden) return null;
  return (
    <Toaster
      position="bottom-center"
      // Adsız bölüm yer işareti sayılmaz; bildirim yokken sayfada boş bir bölge listelenmesin.
      ref={(section) => section?.removeAttribute("aria-label")}
      className="z-40! font-sans!"
    />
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
