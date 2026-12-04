import { useEffect, useRef, useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import type { DocumentGate } from "@ftksaas/api-contracts";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import {
  Field,
  FieldGroup,
  FieldSet,
  FieldLegend,
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Input } from "@ftksaas/ui/components/input";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import { Button } from "@ftksaas/ui/components/button";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
export interface DocumentDraft {
  name: string;
  format: "file" | "digital";
  language: "tr" | "en";
  digitalText: string;
  versionLabel: string;
  gates: DocumentGate[];
  renewedAcceptance: boolean | undefined;
}
export type DocumentDraftErrors = Partial<
  Record<"name" | "versionLabel" | "file" | "digitalText" | "gates" | "renewedAcceptance", string>
>;
export interface DocumentHistoryRow {
  id: string;
  version: string;
  published: string;
  renewal: string;
}
export function DocumentSheet({
  draft,
  onDraft,
  onFile,
  fileLabel,
  mode,
  history,
  preview,
  reviewed,
  canPublish,
  onReviewed,
  onPreview,
  onPublish,
  onClose,
  locked = false,
  readOnly = false,
  fixedName = false,
  errors,
  notice,
}: {
  draft: DocumentDraft;
  onDraft: (value: DocumentDraft) => void;
  onFile: (file: File | undefined) => void;
  fileLabel?: string;
  mode: "new" | "draft" | "version";
  history: DocumentHistoryRow[] | null;
  preview?: ReactNode;
  reviewed: boolean;
  canPublish: boolean;
  onReviewed: (value: boolean) => void;
  onPreview: () => void;
  onPublish: () => void;
  onClose: () => void;
  locked?: boolean;
  readOnly?: boolean;
  fixedName?: boolean;
  errors?: DocumentDraftErrors;
  notice?: ReactNode;
}) {
  const { t } = useTranslation(),
    id = useId(),
    disabled = locked || readOnly;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (errors && Object.keys(errors).length)
      form.current
        ?.querySelector<HTMLElement>(
          'input[aria-invalid="true"], textarea[aria-invalid="true"], [aria-invalid="true"] input',
        )
        ?.focus();
  }, [errors]);
  const set = <K extends keyof DocumentDraft>(key: K, value: DocumentDraft[K]) =>
    onDraft({ ...draft, [key]: value });
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
    >
      <SheetHeader className="flex-row items-start justify-between gap-3">
        <div className="min-w-0">
          <SheetTitle>{mode === "new" ? t(($) => $.documents.add) : draft.name}</SheetTitle>
          <SheetDescription>{t(($) => $.documents.editorDescriptions[mode])}</SheetDescription>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          isDisabled={locked}
          aria-label={t(($) => $.audit.close)}
          onPress={onClose}
        >
          <XIcon />
        </Button>
      </SheetHeader>
      <form
        ref={form}
        id={id}
        method="post"
        aria-label={t(($) => $.documents.editorTitle)}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!disabled) onPreview();
        }}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5"
      >
        {notice}
        {mode === "version" && (
          <FieldSet>
            <FieldLegend>{t(($) => $.documents.history)}</FieldLegend>
            {history === null ? (
              <p>{t(($) => $.documents.historyUnread)}</p>
            ) : (
              <ItemGroup>
                {history.map((row) => (
                  <Item key={row.id} role="listitem" className="px-0">
                    <ItemContent>
                      <ItemTitle>
                        <span className="flex w-full flex-wrap justify-between gap-2">
                          <span>{row.version}</span>
                          <span className="text-muted-foreground tabular-nums">
                            {row.published}
                          </span>
                        </span>
                      </ItemTitle>
                      <ItemDescription>{row.renewal}</ItemDescription>
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
            )}
          </FieldSet>
        )}
        <FieldGroup className="gap-4">
          <Field data-invalid={Boolean(errors?.name)}>
            <FieldLabel htmlFor={`${id}-name`}>{t(($) => $.documents.name)}</FieldLabel>
            <Input
              id={`${id}-name`}
              name="name"
              value={draft.name}
              readOnly={mode === "version" || fixedName}
              disabled={disabled}
              aria-invalid={Boolean(errors?.name)}
              aria-describedby={errors?.name ? `${id}-name-error` : undefined}
              onChange={(e) => set("name", e.target.value)}
            />
            {(mode === "version" || fixedName) && (
              <FieldDescription>{t(($) => $.documents.fixedName)}</FieldDescription>
            )}
            {errors?.name && <FieldError id={`${id}-name-error`}>{errors.name}</FieldError>}
          </Field>
          <Field data-invalid={Boolean(errors?.versionLabel)}>
            <FieldLabel htmlFor={`${id}-version`}>{t(($) => $.documents.versionLabel)}</FieldLabel>
            <Input
              id={`${id}-version`}
              name="version_label"
              value={draft.versionLabel}
              disabled={disabled}
              aria-invalid={Boolean(errors?.versionLabel)}
              aria-describedby={errors?.versionLabel ? `${id}-version-error` : undefined}
              onChange={(e) => set("versionLabel", e.target.value)}
            />
            {errors?.versionLabel && (
              <FieldError id={`${id}-version-error`}>{errors.versionLabel}</FieldError>
            )}
          </Field>
          {mode !== "draft" && (
            <FieldSet className="gap-0">
              <FieldLegend variant="label" className="mb-1">
                {t(($) => $.documents.format)}
              </FieldLegend>
              <ToggleGroup
                aria-label={t(($) => $.documents.format)}
                variant="segmented"
                spacing={0.5}
                selectionMode="single"
                disallowEmptySelection
                isDisabled={disabled}
                selectedKeys={[draft.format]}
                onSelectionChange={(keys) => {
                  const value = [...keys][0];
                  if (value === "file" || value === "digital") set("format", value);
                }}
              >
                <ToggleGroupItem id="file">{t(($) => $.documents.formatFile)}</ToggleGroupItem>
                <ToggleGroupItem id="digital">
                  {t(($) => $.documents.formatDigital)}
                </ToggleGroupItem>
              </ToggleGroup>
            </FieldSet>
          )}
          {draft.format === "digital" ? (
            <>
              <Field>
                <FieldLabel htmlFor={`${id}-language`}>
                  {t(($) => $.documents.digitalLanguage)}
                </FieldLabel>
                <NativeSelect
                  id={`${id}-language`}
                  value={draft.language}
                  disabled={disabled}
                  onChange={(event) => set("language", event.target.value === "en" ? "en" : "tr")}
                >
                  <NativeSelectOption value="tr">Türkçe</NativeSelectOption>
                  <NativeSelectOption value="en">English</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field data-invalid={Boolean(errors?.digitalText)}>
                <FieldLabel htmlFor={`${id}-digital`}>
                  {t(($) => $.documents.formatDigital)}
                </FieldLabel>
                <Textarea
                  id={`${id}-digital`}
                  rows={7}
                  required
                  value={draft.digitalText}
                  disabled={disabled}
                  aria-invalid={Boolean(errors?.digitalText)}
                  aria-describedby={errors?.digitalText ? `${id}-digital-error` : undefined}
                  onChange={(event) => set("digitalText", event.target.value)}
                />
                {errors?.digitalText && (
                  <FieldError id={`${id}-digital-error`}>{errors.digitalText}</FieldError>
                )}
              </Field>
            </>
          ) : (
            <Field data-invalid={Boolean(errors?.file)}>
              <FieldLabel htmlFor={`${id}-file`}>{t(($) => $.documents.file)}</FieldLabel>
              <Input
                id={`${id}-file`}
                name="file"
                type="file"
                accept=".pdf,.txt,application/pdf,text/plain"
                disabled={disabled}
                aria-invalid={Boolean(errors?.file)}
                aria-describedby={`${id}-file-hint${errors?.file ? ` ${id}-file-error` : ""}`}
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              <FieldDescription id={`${id}-file-hint`}>
                {t(($) => $.documents.fileHint)}
                {fileLabel && <span className="mt-1 block wrap-anywhere">{fileLabel}</span>}
              </FieldDescription>
              {errors?.file && <FieldError id={`${id}-file-error`}>{errors.file}</FieldError>}
            </Field>
          )}
          <FieldSet className="gap-2">
            <FieldLegend>{t(($) => $.documents.needTitle)}</FieldLegend>
            {(["sale", "reservation", "attendance", "event_registration"] as const).map((gate) => (
              <Field
                key={gate}
                orientation="horizontal"
                data-invalid={Boolean(errors?.gates)}
                className="items-start gap-2.5 rounded-lg border border-border px-3 py-2.5 has-[[data-selected]]:border-foreground"
              >
                <Checkbox
                  id={`${id}-${gate}`}
                  className="mt-0.5"
                  aria-label={t(($) => $.documents.gates[gate])}
                  aria-invalid={Boolean(errors?.gates)}
                  aria-describedby={`${id}-${gate}-hint${errors?.gates ? ` ${id}-gates-error` : ""}`}
                  isSelected={draft.gates.includes(gate)}
                  isDisabled={disabled}
                  onChange={(selected) =>
                    set(
                      "gates",
                      selected
                        ? [...draft.gates, gate]
                        : draft.gates.filter((value) => value !== gate),
                    )
                  }
                />
                <div className="min-w-0 flex-1">
                  <FieldLabel className="cursor-pointer" htmlFor={`${id}-${gate}`}>
                    {t(($) => $.documents.gates[gate])}
                  </FieldLabel>
                  <FieldDescription id={`${id}-${gate}-hint`}>
                    {t(($) => $.documents.gateHints[gate])}
                  </FieldDescription>
                </div>
              </Field>
            ))}
            {errors?.gates && <FieldError id={`${id}-gates-error`}>{errors.gates}</FieldError>}
          </FieldSet>
          {mode === "version" && (
            <FieldSet className="gap-2">
              <FieldLegend>{t(($) => $.documents.renewal)}</FieldLegend>
              <RadioGroup
                aria-label={t(($) => $.documents.renewal)}
                isInvalid={Boolean(errors?.renewedAcceptance)}
                aria-describedby={errors?.renewedAcceptance ? `${id}-renewal-error` : undefined}
                value={
                  draft.renewedAcceptance === undefined
                    ? ""
                    : draft.renewedAcceptance
                      ? "yes"
                      : "no"
                }
                isDisabled={disabled}
                onChange={(value) => set("renewedAcceptance", value === "yes")}
              >
                <RadioGroupItem value="yes" className="h-auto items-start gap-3">
                  <span className="flex flex-col gap-1">
                    <span>{t(($) => $.documents.renewAll)}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(($) => $.documents.renewAllHint)}
                    </span>
                  </span>
                </RadioGroupItem>
                <RadioGroupItem value="no" className="h-auto items-start gap-3">
                  <span className="flex flex-col gap-1">
                    <span>{t(($) => $.documents.keepAcceptances)}</span>
                    <span className="text-xs text-muted-foreground">
                      {t(($) => $.documents.keepAcceptancesHint)}
                    </span>
                  </span>
                </RadioGroupItem>
              </RadioGroup>
              {errors?.renewedAcceptance && (
                <FieldError id={`${id}-renewal-error`}>{errors.renewedAcceptance}</FieldError>
              )}
            </FieldSet>
          )}
        </FieldGroup>
        {preview && (
          <FieldSet>
            <FieldLegend>{t(($) => $.documents.impact)}</FieldLegend>
            {preview}
            <Field orientation="horizontal">
              <Checkbox
                id={`${id}-review`}
                isSelected={reviewed}
                isDisabled={disabled}
                onChange={onReviewed}
              />
              <FieldLabel htmlFor={`${id}-review`}>{t(($) => $.documents.review)}</FieldLabel>
            </Field>
            <FieldDescription>{t(($) => $.documents.reviewHint)}</FieldDescription>
          </FieldSet>
        )}
        <Alert>
          <AlertDescription>{t(($) => $.documents.selfOnly)}</AlertDescription>
        </Alert>
      </form>
      <SheetFooter className="flex-wrap">
        <Button variant="outline" isDisabled={locked} onPress={onClose}>
          {t(($) => $.documents.cancel)}
        </Button>
        <Button
          form={id}
          type="submit"
          variant="outline"
          isDisabled={disabled || (!!preview && canPublish)}
        >
          {t(($) => $.documents.preview)}
        </Button>
        {preview && (
          <Button isDisabled={disabled || !canPublish || !reviewed} onPress={onPublish}>
            {t(($) => $.documents.publish)}
          </Button>
        )}
      </SheetFooter>
    </Sheet>
  );
}
