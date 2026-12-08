import { useId, type ComponentProps, type ReactNode } from "react";
import { BanIcon } from "lucide-react";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { CardFooter } from "@ftksaas/ui/components/card";
import { TabsTrigger } from "@ftksaas/ui/components/tabs";
import { cn } from "@ftksaas/ui/lib/utils";

/** Sekme çubuğundaki etiket + sayaç (hedef .tabs button + .pill-n). `count` yoksa sayaç çizilmez. */
export function AutomationTabTrigger({
  id,
  label,
  count,
  isDisabled,
}: {
  id: string;
  label: ReactNode;
  count?: number | string;
  isDisabled?: boolean;
}) {
  return (
    <TabsTrigger id={id} isDisabled={isDisabled}>
      {label}
      {count !== undefined && <Badge variant="counter">{count}</Badge>}
    </TabsTrigger>
  );
}

/** Yeniden denenebilir iş uyarısı (hedef p.mg-warn + outline sm düğme). Düğme `action` yuvasında gelir. */
export function AutomationRetryBanner({
  children,
  action,
  className,
}: {
  children: ReactNode;
  action?: { label: ReactNode; onPress: () => void; isDisabled?: boolean };
  className?: string;
}) {
  return (
    <Alert variant="inline-destructive" role="status" className={className}>
      <BanIcon aria-hidden="true" />
      <AlertDescription>
        {children}
        {action && (
          <Button
            variant="outline"
            size="sm"
            className="ms-2"
            isDisabled={action.isDisabled}
            onPress={action.onPress}
          >
            {action.label}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

/** "Ne zaman" hücresi: segment adı (500) + altında muted 12px tetikleyici metni. */
export function AutomationWhenCell({
  segment,
  trigger,
}: {
  segment: ReactNode;
  trigger: ReactNode;
}) {
  return (
    <div className="grid gap-0.5 whitespace-normal">
      <span className="font-medium">{segment}</span>
      <span className="text-xs text-muted-foreground">{trigger}</span>
    </div>
  );
}

export type AutomationJobTone = "ok" | "partial" | "bad" | "soft";

const toneVariant = {
  ok: "success",
  partial: "outline",
  bad: "destructive-outline",
  soft: "secondary",
} as const;

/** "Son iş" hücresi: tnum zaman + durum rozeti ya da muted boş metin. */
export function AutomationLastJobCell({
  time,
  status,
  emptyLabel,
}: {
  time?: ReactNode;
  status?: { label: ReactNode; tone: AutomationJobTone };
  emptyLabel: ReactNode;
}) {
  if (!time && !status) return <span className="text-muted-foreground">{emptyLabel}</span>;
  return (
    <div className="grid justify-items-start gap-0.5">
      {time && <span className="text-xs text-muted-foreground tabular-nums">{time}</span>}
      {status && <Badge variant={toneVariant[status.tone]}>{status.label}</Badge>}
    </div>
  );
}

/** Ekran okuyucuya özel ipucu; görünümü hedeften ayırmaz. Denetimin aria-describedby'ı bu id'ye bağlanır. */
export function UnavailableHint({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} className="sr-only">
      {children}
    </span>
  );
}

/**
 * Hedefteki yerinde ve normal görünümde çizilen, ama etkisiz düğme. `disabled` HTML özniteliği
 * yerine aria-disabled kullanır (odaklanabilir, soluk görünmez); basma olayı iletilmez.
 * `unavailable` false ise normal Button gibi çalışır.
 */
export function UnavailableButton({
  unavailable = false,
  hint,
  onPress,
  ...props
}: ComponentProps<typeof Button> & { unavailable?: boolean; hint?: ReactNode }) {
  const hintId = useId();
  if (!unavailable) return <Button onPress={onPress} {...props} />;
  return (
    <>
      <Button
        {...props}
        aria-disabled="true"
        aria-describedby={hint ? hintId : undefined}
        onPress={undefined}
      />
      {hint && <UnavailableHint id={hintId}>{hint}</UnavailableHint>}
    </>
  );
}

type RowAction = {
  label: ReactNode;
  onPress: () => void;
  isDisabled?: boolean;
  /** true: düğme yerinde ve normal görünümde çizilir, basılmaz (aria-disabled). */
  unavailable?: boolean;
  /** Etkisiz düğmenin ekran okuyucu açıklaması (görünmez). */
  hint?: ReactNode;
};

/** "Eylem" hücresi: Düzenle + Şimdi çalıştır (outline sm). `run.unavailable` ile çalıştır etkisiz çizilir. */
export function AutomationRowActions({ edit, run }: { edit: RowAction; run?: RowAction }) {
  return (
    <div className="flex justify-end gap-1.5">
      {[edit, run].map(
        (action, index) =>
          action && (
            <UnavailableButton
              key={index}
              variant="outline"
              size="sm"
              isDisabled={action.isDisabled}
              unavailable={action.unavailable}
              hint={action.hint}
              onPress={action.onPress}
            >
              {action.label}
            </UnavailableButton>
          ),
      )}
    </div>
  );
}

/** Kart alt bilgisi (hedef .card-f): her çocuk `AutomationCardStatus` olur, iki uç arasında boşluk alır. */
export function AutomationCardFooter({ children }: { children: ReactNode }) {
  return <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2">{children}</CardFooter>;
}

export function AutomationCardStatus({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("text-[0.8125rem] text-muted-foreground", className)}>{children}</span>
  );
}

/** Çekmecedeki başlık + açıklama + sağda anahtar satırı (hedef .opt-row). `control` yuvası Switch alır. */
export function AutomationSwitchRow({
  title,
  description,
  control,
}: {
  title: ReactNode;
  description?: ReactNode;
  control: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="grid gap-0.5">
        <p className="font-medium">{title}</p>
        {description && <p className="text-[0.8125rem] text-muted-foreground">{description}</p>}
      </div>
      {control}
    </div>
  );
}

/** Çekmecedeki "Etki" listesi (hedef .sub + ul.aff). */
export function AutomationEffectList({
  heading,
  items,
}: {
  heading: ReactNode;
  items: ReactNode[];
}) {
  return (
    <div className="grid gap-2">
      <p className="text-[0.8125rem] font-medium">{heading}</p>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
        {items.map((item, index) => (
          <li key={index} className="px-3 py-2.5 text-[0.8125rem]">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
