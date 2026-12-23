import { useEffect, useId, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DigitalDocumentContent, ContentTemplateView } from "@ftksaas/api-contracts";
import { Button } from "@ftksaas/ui/components/button";
import { Dialog, DialogTitle } from "@ftksaas/ui/components/dialog";
import { Field, FieldDescription, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { readIntoCurrentQuery } from "../../lib/cache-invalidation";
import { useCompletion } from "../../lib/completion-notice";
import type { ClientScope } from "../../lib/scoped-backend";
import { EventCommandNotice } from "../events/event-command-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { SettingsReviewDialog } from "../settings/settings-review-dialog";
import {
  catalogIntent,
  readCatalogResult,
  writeCatalogIntent,
  type DocumentCatalogIntent,
} from "./document-catalog";
import {
  catalogState,
  isCatalogLanguage,
  nextTranslationVersion,
  otherLanguage,
  type CatalogEntry,
  type CatalogLanguage,
} from "./document-catalog-rows";
import { isDocumentTextTooLong, validDocumentText } from "./document-draft";

type TextValues = { name: string; text: string };

export function DocumentCatalogDialog({
  scope,
  entry,
  rows,
  queryKey,
  onClose,
  onLockChange,
  onAccessLost,
  onNewVersion,
}: {
  scope: ClientScope;
  entry: CatalogEntry;
  /** Aynı belgenin katalogdaki bütün satırları. */
  rows: ContentTemplateView[];
  queryKey: QueryKey;
  onClose: () => void;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  /** Üyenin kabul ettiği asıl metin yalnız etkisi gösterilen yeni belge sürümüyle değişir. */
  onNewVersion: (text: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queries = useQueryClient();
  const { document, row } = entry;
  const [adding, setAdding] = useState<CatalogLanguage>();
  const [review, setReview] = useState<{ intent: DocumentCatalogIntent; message: string }>();
  const [accepted, setAccepted] = useState(false);
  const state = catalogState(row);
  const translation = !!adding || !entry.source;
  const unused = !adding && (state === "retired" || state === "invalidated");
  const missing =
    entry.source && state === "published"
      ? otherLanguage(
          rows.filter((item) => item.source_version === row.source_version && !item.retired),
        )
      : undefined;
  const form = useForm({
    defaultValues: { name: entry.name, text: row.content.text } as TextValues,
    onSubmit: ({ value }) => save(value),
  });
  const values = useStore(form.store, (store) => store.values);
  const command = useMemberCommand({
    write: writeCatalogIntent,
    readResult: (intent: DocumentCatalogIntent, resultId) =>
      readIntoCurrentQuery(queries, queryKey, () => readCatalogResult(intent, resultId)),
    onAccessLost,
  });
  const { locked } = command;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  const saved = command.state === "saved" ? review?.message : undefined;
  useCompletion(saved, onClose);
  const writable = !document.read_only && !locked && !command.unavailable;
  const editable = writable && !unused;
  const language = adding ?? row.language;
  const languageName = isCatalogLanguage(language)
    ? t(($) => $.documents.contentCatalog.languages[language])
    : language;
  const valid =
    validDocumentText(values.text) &&
    values.name.trim().length > 0 &&
    // Yayındaki çeviri aynı metinle yeniden taslak olmaz.
    (adding !== undefined ||
      state === "draft" ||
      // Belgenin ana metni yeni sürüm çekmecesinde sürer; değişmeden de açılabilir.
      !translation ||
      values.text !== row.content.text ||
      values.name.trim() !== entry.name);
  const code = `${entry.code} · ${t(($) => $.documents.contentCatalog.channelDocument)}`;

  function open(
    action: "draft" | "publish" | "retire" | "invalidate",
    revision: number,
    intent: DocumentCatalogIntent,
    name = entry.name,
  ) {
    command.reset();
    setAccepted(false);
    setReview({
      intent,
      message: t(($) => $.documents.contentCatalog.result[action], {
        name,
        revision: revision.toString(),
      }),
    });
  }
  function save({ name, text }: TextValues, publish = state === "draft" && !adding) {
    if (!editable || !valid) return;
    if (!translation) {
      onNewVersion(text);
      return;
    }
    const continues = state === "draft" && !adding;
    const version = continues
      ? row.version
      : nextTranslationVersion(rows, row.source_version, language);
    const content: DigitalDocumentContent = {
      name: name.trim(),
      language: language === "en" ? "en" : "tr",
      text,
      template_id: "document.text",
      template_version: "1",
    };
    const action = publish ? "publish" : "draft";
    open(
      action,
      version,
      catalogIntent(
        scope,
        document.scope === "organization",
        document.document_id!,
        row.source_version,
        {
          language,
          version,
          ...(continues ? { rowId: row.id, revision: row.revision } : {}),
        },
        action,
        content,
      ),
      content.name,
    );
  }
  function remove(action: "retire" | "invalidate") {
    open(
      action,
      entry.revision,
      catalogIntent(
        scope,
        document.scope === "organization",
        document.document_id!,
        row.source_version,
        { language: row.language, version: row.version, rowId: row.id, revision: row.revision },
        action,
      ),
    );
  }
  function closeReview() {
    command.reset();
    setReview(undefined);
  }
  if (review)
    return (
      <SettingsReviewDialog
        open
        title={t(($) => $.documents.contentCatalog.action[review.intent.request.action])}
        description={t(($) => $.documents.contentCatalog.effect[review.intent.request.action])}
        rows={[{ id: row.id, title: values.name.trim() || entry.name, detail: code }]}
        accepted={accepted}
        onAccepted={setAccepted}
        onClose={closeReview}
        locked={locked}
        pending={command.busy}
        onApply={command.state === "ready" ? () => void command.start(review.intent) : undefined}
        recoveryActions={
          !["ready", "writing", "saved"].includes(command.state) && !command.busy ? (
            <EventCommandNotice command={command} receiptAvailable={false} onReload={closeReview} />
          ) : undefined
        }
      />
    );
  return (
    <Dialog
      isOpen
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
      showCloseButton={false}
      overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
      // Hedefte alan çerçevesi kart çerçevesiyle aynı açık tondadır.
      className="max-h-[calc(100dvh-2rem)] w-[min(26rem,calc(100vw-2rem))] max-w-none gap-0 overflow-y-auto border p-0 [--input:var(--control-outline-border)] sm:max-w-none [&>[data-slot=dialog]]:gap-0"
    >
      <form
        method="post"
        noValidate
        aria-label={entry.name}
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <div className="px-5 pt-4">
          <DialogTitle className="leading-[1.4] font-semibold tracking-[-0.01em] wrap-anywhere">
            {adding
              ? t(($) => $.documents.contentCatalog.translation, {
                  name: entry.name,
                  language: languageName,
                })
              : `${entry.name} · ${t(($) => $.documents.contentCatalog.revisionValue, {
                  revision: entry.revision.toString(),
                })}`}
          </DialogTitle>
        </div>
        <div className="px-5 py-4 leading-normal">
          <p className="mb-5 text-muted-foreground" title={row.code}>
            {translation ? `${code} · ${languageName}` : code}
          </p>
          {translation && (
            <form.Field name="name">
              {(field) => (
                <Field className="mb-3">
                  <FieldLabel htmlFor={`${id}-name`}>
                    {t(($) => $.documents.contentCatalog.name)}
                  </FieldLabel>
                  <Input
                    id={`${id}-name`}
                    name={field.name}
                    autoComplete="off"
                    maxLength={200}
                    value={field.state.value}
                    readOnly={!editable}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                </Field>
              )}
            </form.Field>
          )}
          <form.Field name="text">
            {(field) => (
              <Field className="gap-y-0">
                <FieldLabel htmlFor={`${id}-text`} className="mb-3">
                  {t(($) => $.documents.contentCatalog.text)}
                </FieldLabel>
                <Textarea
                  id={`${id}-text`}
                  name={field.name}
                  rows={7}
                  value={field.state.value}
                  readOnly={!editable}
                  aria-describedby={`${id}-hint`}
                  className="field-sizing-fixed h-36 resize-y rounded-md border-input bg-transparent px-3 text-sm leading-[normal] shadow-xs read-only:bg-muted read-only:text-muted-foreground read-only:shadow-none"
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldDescription id={`${id}-hint`} variant="hint" className="mt-5! leading-normal">
                  {isDocumentTextTooLong(field.state.value)
                    ? t(($) => $.documents.digitalTooLong)
                    : unused
                      ? t(($) => $.documents.contentCatalog.hints.unused)
                      : adding || state === "draft"
                        ? t(($) => $.documents.contentCatalog.hints.draft)
                        : translation
                          ? t(($) => $.documents.contentCatalog.hints.translation)
                          : t(($) => $.documents.contentCatalog.hints.published)}
                </FieldDescription>
              </Field>
            )}
          </form.Field>
          {missing && !adding && editable && (
            <Button
              variant="muted-link"
              size="sm"
              className="mt-1 h-auto min-h-6 border-0 p-0 text-xs"
              onPress={() => {
                setAdding(missing);
                form.setFieldValue("text", "");
              }}
            >
              {t(($) => $.documents.contentCatalog.newTranslation, {
                language: t(($) => $.documents.contentCatalog.languages[missing]),
              })}
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 rounded-b-xl border-t bg-muted/50 px-5 py-2.5">
          {!adding && writable && state === "published" && (
            <Button
              variant="outline-subtle"
              className="rounded-md px-4"
              onPress={() => remove("retire")}
            >
              {t(($) => $.documents.contentCatalog.action.retire)}
            </Button>
          )}
          {/* Kaldırılan metin de önceden hazırlanmış kabuller için geçersiz kılınabilir. */}
          {!adding && writable && (state === "published" || state === "retired") && (
            <Button
              variant="outline-subtle"
              className="rounded-md px-4"
              onPress={() => remove("invalidate")}
            >
              {t(($) => $.documents.contentCatalog.action.invalidate)}
            </Button>
          )}
          {!adding && editable && state === "draft" && (
            <Button
              variant="outline-subtle"
              className="rounded-md px-4"
              isDisabled={!valid}
              onPress={() => save(values, false)}
            >
              {t(($) => $.documents.contentCatalog.saveDraft)}
            </Button>
          )}
          <Button variant="outline-subtle" className="rounded-md px-4" onPress={onClose}>
            {editable ? t(($) => $.documents.cancel) : t(($) => $.documents.close)}
          </Button>
          {editable && (
            <Button type="submit" className="rounded-md px-4" isDisabled={!valid}>
              {!translation
                ? t(($) => $.documents.contentCatalog.newVersion)
                : adding
                  ? t(($) => $.documents.contentCatalog.saveDraft)
                  : state === "draft"
                    ? t(($) => $.documents.contentCatalog.publish)
                    : t(($) => $.documents.contentCatalog.newDraft)}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
