import { useId, type ComponentProps, type ReactNode } from "react";
import { BanIcon, PlusIcon } from "lucide-react";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { TabsList, TabsTrigger } from "@ftksaas/ui/components/tabs";
import { cn } from "@ftksaas/ui/lib/utils";

/**
 * Sayfa başlığı (hedef .page-head): 24px/1.25 başlık, tek satıra sığan 14px/1.5 açıklama,
 * sağda alta hizalı eylem yuvası. Dış boşluk (sayfa gutter'ı, alt aralık) çağıranındır.
 */
export function AutomationPageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl leading-tight font-semibold">{title}</h1>
        {description && (
          <p className="mt-1 text-sm leading-normal text-muted-foreground">{description}</p>
        )}
      </div>
      {actions}
    </header>
  );
}

/** Sayfa eylemi (hedef .btn + ikon): 0 16px dolgu, ikon tarafında dolgu daralmaz. */
export function AutomationAddButton({
  label,
  onPress,
  isDisabled,
}: {
  label: ReactNode;
  onPress?: () => void;
  isDisabled?: boolean;
}) {
  return (
    <Button
      className="py-0 has-data-[icon=inline-start]:pl-4"
      isDisabled={isDisabled}
      onPress={onPress}
    >
      <PlusIcon data-icon="inline-start" aria-hidden="true" />
      {label}
    </Button>
  );
}

/** Sekme çubuğu (hedef .tabs): segmented liste; liste metni ön plan renginde. */
export function AutomationTabsList({ className, ...props }: ComponentProps<typeof TabsList>) {
  return (
    <TabsList
      variant="segmented"
      className={cn("max-w-full justify-start overflow-x-auto text-foreground", className)}
      {...props}
    />
  );
}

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
    <TabsTrigger
      id={id}
      isDisabled={isDisabled}
      className="leading-normal transition-colors max-sm:whitespace-normal max-sm:group-data-[variant=segmented]/tabs-list:flex-auto max-sm:group-data-[variant=segmented]/tabs-list:px-2.5"
    >
      {label}
      {count !== undefined && (
        <Badge variant="counter" className="ms-0.5 gap-0 rounded-full font-medium">
          {count}
        </Badge>
      )}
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
            variant="outline-subtle"
            size="sm"
            className="ms-2 py-0 text-[0.8125rem] text-foreground"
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
      <span className="text-xs leading-normal text-muted-foreground">{trigger}</span>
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
      {time && (
        <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{time}</span>
      )}
      {status && (
        <Badge variant={toneVariant[status.tone]} className="rounded-full py-0 leading-normal">
          {status.label}
        </Badge>
      )}
    </div>
  );
}

/** Ekran okuyucuya özel ipucu; görünümü hedeften ayırmaz. Denetimin aria-describedby'ı bu id'ye bağlanır. */
/** Son işler "İş durumu" hücresi (hedef stBadge + "Yeniden denenebilir" soft rozeti). */
export function AutomationJobStateCell({
  status,
  retryable,
}: {
  status: { label: ReactNode; tone: AutomationJobTone };
  retryable?: ReactNode;
}) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant={toneVariant[status.tone]} className="rounded-full py-0 leading-normal">
        {status.label}
      </Badge>
      {retryable && (
        <Badge variant="secondary" className="rounded-full py-0 leading-normal">
          {retryable}
        </Badge>
      )}
    </span>
  );
}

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
    <div className="ms-auto flex w-max gap-1.5">
      {[edit, run].map(
        (action, index) =>
          action && (
            <UnavailableButton
              key={index}
              variant="outline-subtle"
              size="sm"
              className="py-0"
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

/**
 * Tablo kartı (hedef .card + .table-wrap): 12px köşe, kart iç dolgusu ve aralığı yok; tablo
 * 0 20px 4px dolgulu sarmalda, satır yüksekliği 1.5. `header` (ör. sr-only başlık) ve `footer`
 * (AutomationCardFooter) yuvaları kart sınırında kalır.
 */
export function AutomationTableCard({
  contentClassName,
  header,
  footer,
  children,
}: {
  contentClassName?: string;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="gap-0 rounded-(--radius-card) py-0 leading-normal **:data-[slot=table]:leading-normal **:data-[slot=table-head]:leading-normal">
      {header}
      <CardContent className={cn("pb-1", contentClassName)}>{children}</CardContent>
      {footer}
    </Card>
  );
}

/** Kart alt bilgisi (hedef .card-f): her çocuk `AutomationCardStatus` olur, iki uç arasında boşluk alır. */
export function AutomationCardFooter({ children }: { children: ReactNode }) {
  return (
    <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 rounded-b-(--radius-card) leading-normal [.border-t]:pt-2.5">
      {children}
    </CardFooter>
  );
}

export function AutomationCardStatus({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("text-[0.8125rem] leading-normal text-muted-foreground", className)}>
      {children}
    </span>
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
