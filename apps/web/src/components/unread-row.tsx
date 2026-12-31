import type { ReactNode } from "react";
import { ReadRetryButton } from "./read-retry-button";

/** Okunamayan bölümün kısa metni ve yalnız o okumayı yineleyen ikon. */
export function UnreadRow({
  children,
  isDisabled,
  onRetry,
}: {
  children?: ReactNode;
  isDisabled?: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="flex items-center gap-1 text-sm text-muted-foreground">
      {children && <p>{children}</p>}
      <ReadRetryButton isDisabled={isDisabled} onPress={onRetry} />
    </div>
  );
}
