import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BanIcon } from "lucide-react";
import type { DocumentGate, ManagedDocumentType } from "@ftksaas/api-contracts";
import { Button } from "@ftksaas/ui/components/button";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { RadioGroup } from "@ftksaas/ui/components/radio-group";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@ftksaas/ui/components/sheet";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { PendingButton } from "../../components/completion-notice";
import { MemberRightOption } from "../../components/member-right-option";
import { DocumentFactList, type DocumentFact } from "./document-fact-list";

export interface DocumentDraft {
  name: string;
  format: "file" | "digital";
  digitalText: string;
  gates: DocumentGate[];
  renewedAcceptance: boolean;
  level: "center" | "organization";
  /** Ortak belgede zorunlu; başlıktan tahmin edilmez. */
  type?: ManagedDocumentType;
}
const documentTypes = [
  "privacy_notice",
  "explicit_consent",
  "marketing_consent",
  "membership_agreement",
  "custom",
] as const;
/** Hedefteki işletim sistemi kutusunun ölçüsü; dokunma alanı ortak bileşenden gelir. */
const smallCheck =
  "mt-0.75 mr-0.75 ml-1 size-3.25 rounded-[0.15625rem] border-muted-foreground bg-[light-dark(var(--background),var(--muted))] [&_svg]:size-2.5! [&_svg]:stroke-4";
const documentGates = ["sale", "reservation", "attendance", "event_registration"] as const;

function OptionText({ title, hint }: { title: string; hint: string }) {
  return (
    <span className="block leading-normal">
      <b className="block font-medium">{title}</b>
      <span className="block text-xs leading-normal text-muted-foreground">{hint}</span>
    </span>
  );
}

function CheckOption({
  title,
  hint,
  selected,
  disabled,
  onChange,
  className,
}: {
  title: string;
  hint: string;
  selected: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <Field
      orientation="horizontal"
      className={`items-start gap-2.5 rounded-lg border px-3 py-2.5 has-data-selected:border-foreground ${className ?? ""}`}
    >
      <Checkbox
        id={id}
        className={smallCheck}
        aria-label={title}
        aria-describedby={`${id}-hint`}
        isSelected={selected}
        isDisabled={disabled}
        onChange={onChange}
      />
      <div className="min-w-0 flex-1 leading-normal">
        <FieldLabel htmlFor={id} className="w-full cursor-pointer">
          {title}
        </FieldLabel>
        <FieldDescription id={`${id}-hint`} variant="hint" className="mt-0! leading-normal">
          {hint}
        </FieldDescription>
      </div>
    </Field>
  );
}

export function DocumentSheet({
  draft,
  onDraft,
  onFile,
  fileInfo,
  mode,
  currentVersion,
  fixedFormat,
  fixedType,
  usedTypes,
  draftContent,
  history,
  impact,
  blocked,
  stale,
  error,
  reviewed,
  valid,
  canPublish,
  onReviewed,
  onPreview,
  onPublish,
  onClose,
  locked,
  pending,
  readOnly,
  notice,
}: {
  draft: DocumentDraft;
  onDraft: (value: DocumentDraft) => void;
  onFile: (file: File | undefined) => void;
  fileInfo?: string;
  mode: "new" | "draft" | "version";
  currentVersion?: number;
  fixedFormat: boolean;
  /** Belgenin türü bir kez atanınca değişmez. */
  fixedType: boolean;
  /** Başka bir ortak belgesi olan türler; yeni sürüm o belgeden hazırlanır. */
  usedTypes: ManagedDocumentType[];
  /** Yüklenmiş taslağın yayından önce okunması. */
  draftContent?: ReactNode;
  history?: ReactNode;
  impact?: DocumentFact[];
  blocked?: string;
  stale?: string;
  error?: string;
  reviewed: boolean;
  valid: boolean;
  canPublish: boolean;
  onReviewed: (value: boolean) => void;
  onPreview: () => void;
  onPublish: () => void;
  onClose: () => void;
  locked: boolean;
  /** Süren iş; ilgili düğmede bekleme işareti gösterilir. */
  pending?: "preview" | "publish";
  readOnly: boolean;
  notice?: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const disabled = locked || readOnly;
  const set = <K extends keyof DocumentDraft>(key: K, value: DocumentDraft[K]) =>
    onDraft({ ...draft, [key]: value });
  const labelRow = "flex items-center justify-between gap-2";
  const impactHeading = useRef<HTMLHeadingElement>(null),
    staleNotice = useRef<HTMLParagraphElement>(null);
  const impactShown = !!impact;
  useEffect(() => {
    // Etki gelince basılan düğme kapanır, süre dolunca onay kutusu kalkar; odak panelde kalır.
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.matches(":disabled")) return;
    (impactHeading.current ?? staleNotice.current)?.focus({ preventScroll: true });
  }, [impactShown, stale]);
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={!locked}
      // Hedefte alan ve liste çerçeveleri aynı açık tondadır; yüksek karşıtlıkta koyu ton korunur.
      className="[--input:var(--control-outline-border)] **:data-[slot=sheet-close]:right-5"
      closeButtonStyle="ghost"
      closeLabel={t(($) => $.documents.close)}
    >
      <SheetHeader className="pe-15">
        <SheetTitle id={`${id}-title`} className="leading-[1.4] tracking-[-0.01em] wrap-anywhere">
          {mode === "new" ? t(($) => $.documents.add) : draft.name}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {t(($) => $.documents.editorDescriptions[mode], {
            version: currentVersion?.toString() ?? "",
          })}
        </SheetDescription>
      </SheetHeader>
      <form
        id={id}
        method="post"
        aria-labelledby={`${id}-title`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && valid && !impact) onPreview();
        }}
        className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-5 py-4 leading-normal"
      >
        {notice}
        {history}
        <Field>
          <div className={labelRow}>
            <FieldLabel htmlFor={`${id}-name`}>{t(($) => $.documents.name)}</FieldLabel>
            {mode !== "new" && (
              <FieldDescription
                id={`${id}-name-hint`}
                variant="hint"
                className="m-0! leading-normal font-medium"
              >
                {mode === "version"
                  ? t(($) => $.documents.fixedName)
                  : t(($) => $.documents.fixedDraftName)}
              </FieldDescription>
            )}
          </div>
          <Input
            id={`${id}-name`}
            name="name"
            autoComplete="off"
            autoFocus={mode !== "version"}
            placeholder={t(($) => $.documents.namePlaceholder)}
            maxLength={draft.format === "digital" ? 200 : 500}
            value={draft.name}
            readOnly={mode !== "new"}
            disabled={disabled}
            aria-describedby={mode === "new" ? undefined : `${id}-name-hint`}
            onChange={(event) => set("name", event.target.value)}
          />
        </Field>
        {draft.level === "organization" ? (
          <Field>
            <div className={labelRow}>
              <FieldLabel htmlFor={`${id}-type`}>{t(($) => $.documents.type)}</FieldLabel>
              {fixedType && (
                <FieldDescription
                  id={`${id}-type-fixed`}
                  variant="hint"
                  className="m-0! leading-normal font-medium"
                >
                  {t(($) => $.documents.fixedType)}
                </FieldDescription>
              )}
            </div>
            <NativeSelect
              id={`${id}-type`}
              name="type"
              className="[&_select]:border-(--control-outline-border)"
              value={draft.type ?? ""}
              disabled={disabled || fixedType}
              aria-describedby={fixedType ? `${id}-type-fixed` : `${id}-type-hint`}
              onChange={(event) =>
                set(
                  "type",
                  documentTypes.find((type) => type === event.target.value),
                )
              }
            >
              <NativeSelectOption value="" disabled>
                {t(($) => $.documents.typePlaceholder)}
              </NativeSelectOption>
              {documentTypes.map((type) => (
                <NativeSelectOption key={type} value={type} disabled={usedTypes.includes(type)}>
                  {t(($) => $.documents.types[type])}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {!fixedType && (
              <FieldDescription id={`${id}-type-hint`} variant="hint" className="leading-normal">
                {t(($) => $.documents.typeHint)}
              </FieldDescription>
            )}
          </Field>
        ) : (
          mode === "new" && (
            <p className="text-xs leading-normal text-muted-foreground">
              {t(($) => $.documents.centerOnlyHint)}
            </p>
          )
        )}
        <div className="grid gap-1">
          <span className="font-medium">{t(($) => $.documents.format)}</span>
          <ToggleGroup
            aria-label={t(($) => $.documents.formatLabel)}
            variant="segmented"
            size="segmented"
            spacing={0.5}
            className="w-full rounded-md"
            selectionMode="single"
            disallowEmptySelection
            isDisabled={disabled || fixedFormat}
            selectedKeys={[draft.format]}
            onSelectionChange={(keys) => {
              const value = [...keys][0];
              if (value === "file" || value === "digital") set("format", value);
            }}
          >
            {(["file", "digital"] as const).map((format) => (
              <ToggleGroupItem
                key={format}
                id={format}
                // Hedefte sabit biçim soluklaşmaz, yalnız değiştirilemez.
                className="rounded-sm leading-normal disabled:opacity-100 data-selected:shadow-[0_1px_2px_rgb(0_0_0/8%)] data-selected:hover:bg-background"
              >
                {format === "file"
                  ? t(($) => $.documents.formatFile)
                  : t(($) => $.documents.formatDigital)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {draft.format === "digital" ? (
          <Field>
            <div className={labelRow}>
              <FieldLabel htmlFor={`${id}-digital`}>{t(($) => $.documents.digitalText)}</FieldLabel>
              <FieldDescription
                id={`${id}-digital-hint`}
                variant="hint"
                className="m-0! leading-normal font-medium"
              >
                {t(($) => $.documents.digitalHint)}
              </FieldDescription>
            </div>
            <Textarea
              id={`${id}-digital`}
              rows={7}
              required
              autoFocus={mode === "version"}
              value={draft.digitalText}
              disabled={disabled}
              aria-describedby={`${id}-digital-hint`}
              className="field-sizing-fixed h-36 resize-y rounded-md border-input bg-transparent px-3 text-sm leading-[normal] shadow-xs"
              onChange={(event) => set("digitalText", event.target.value)}
            />
          </Field>
        ) : (
          <Field>
            <div className={labelRow}>
              <FieldLabel htmlFor={`${id}-file`}>{t(($) => $.documents.file)}</FieldLabel>
              <FieldDescription
                id={`${id}-file-hint`}
                variant="hint"
                className="m-0! leading-normal font-medium"
              >
                {t(($) => $.documents.fileHint)}
              </FieldDescription>
            </div>
            <Input
              id={`${id}-file`}
              name="file"
              type="file"
              accept=".pdf,.txt,application/pdf,text/plain"
              autoFocus={mode === "version"}
              disabled={disabled}
              aria-describedby={`${id}-file-hint ${id}-file-info`}
              className="px-1 py-0.75 leading-7 text-muted-foreground read-only:bg-transparent read-only:shadow-xs file:mr-2.5 file:h-7 file:rounded-sm file:border file:border-solid file:border-input file:bg-background file:px-2.5"
              onChange={(event) => onFile(event.target.files?.[0])}
            />
            <span
              id={`${id}-file-info`}
              className="text-xs leading-normal text-muted-foreground wrap-anywhere"
            >
              {fileInfo}
            </span>
            {draftContent}
          </Field>
        )}
        <FieldSet className="gap-2">
          <FieldLegend variant="label" className="leading-normal">
            {t(($) => $.documents.needTitle)}
          </FieldLegend>
          {documentGates.map((gate) => (
            <CheckOption
              key={gate}
              title={t(($) => $.documents.gates[gate])}
              hint={t(($) => $.documents.gateHints[gate])}
              selected={draft.gates.includes(gate)}
              disabled={disabled}
              onChange={(selected) =>
                set(
                  "gates",
                  documentGates.filter((value) =>
                    value === gate ? selected : draft.gates.includes(value),
                  ),
                )
              }
            />
          ))}
        </FieldSet>
        {mode === "version" && (
          <FieldSet className="gap-2">
            <FieldLegend variant="label" className="leading-normal">
              {t(($) => $.documents.renewal)}
            </FieldLegend>
            <RadioGroup
              aria-label={t(($) => $.documents.renewal)}
              className="gap-2 **:data-[slot=radio-group-indicator]:mt-0.75! **:data-[slot=radio-group-indicator]:mr-0.75 **:data-[slot=radio-group-indicator]:ml-1.25 **:data-[slot=radio-group-item]:bg-background! **:data-[slot=radio-group-indicator]:size-3.25"
              value={draft.renewedAcceptance ? "yes" : "no"}
              isDisabled={disabled}
              onChange={(value) => set("renewedAcceptance", value === "yes")}
            >
              <MemberRightOption value="yes">
                <OptionText
                  title={t(($) => $.documents.renewAll)}
                  hint={t(($) => $.documents.renewAllHint)}
                />
              </MemberRightOption>
              <MemberRightOption value="no">
                <OptionText
                  title={t(($) => $.documents.keepAcceptances)}
                  hint={t(($) => $.documents.keepAcceptancesHint)}
                />
              </MemberRightOption>
            </RadioGroup>
          </FieldSet>
        )}
        {[error, blocked].map(
          (text) =>
            text && (
              <p
                key={text}
                role="alert"
                className="mt-2 flex items-start gap-2 text-xs leading-normal text-destructive"
              >
                <BanIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span>{text}</span>
              </p>
            ),
        )}
        {impact && (
          <div>
            <h3
              ref={impactHeading}
              tabIndex={-1}
              className="text-[0.8125rem] font-medium outline-none"
            >
              {t(($) => $.documents.impact)}
            </h3>
            <DocumentFactList label={t(($) => $.documents.impact)} strong="value" rows={impact} />
            <CheckOption
              className="mt-3"
              title={t(($) => $.documents.review)}
              hint={t(($) => $.documents.reviewHint)}
              selected={reviewed}
              disabled={disabled || !canPublish}
              onChange={onReviewed}
            />
          </div>
        )}
        {stale && (
          <p
            ref={staleNotice}
            role="status"
            tabIndex={-1}
            className="mt-2 text-xs leading-normal text-muted-foreground outline-none"
          >
            {stale}
          </p>
        )}
      </form>
      <SheetFooter>
        <Button
          variant="outline-subtle"
          className="rounded-md px-4"
          isDisabled={locked}
          onPress={onClose}
        >
          {t(($) => $.documents.cancel)}
        </Button>
        {!impact || !canPublish ? (
          <PendingButton
            type={impact ? "button" : "submit"}
            form={id}
            variant="outline-subtle"
            className="rounded-md px-4"
            pending={pending === "preview"}
            isDisabled={disabled || !valid}
            onPress={impact ? onPreview : undefined}
          >
            {t(($) => $.documents.preview)}
          </PendingButton>
        ) : (
          <PendingButton
            className="rounded-md px-4"
            pending={pending === "publish"}
            isDisabled={disabled || !reviewed}
            onPress={onPublish}
          >
            {t(($) => $.documents.publish)}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
