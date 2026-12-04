import { useEffect, useId, useRef, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Badge } from "@ftksaas/ui/components/badge";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldError, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@ftksaas/ui/components/table";
import { Textarea } from "@ftksaas/ui/components/textarea";
import type { ContentTemplateView, DocumentDirectoryDocument } from "@ftksaas/api-contracts";
import { readIntoCurrentQuery } from "../../lib/cache-invalidation";
import type { ClientScope } from "../../lib/scoped-backend";
import { EventCommandNotice } from "../events/event-command-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { SettingsReviewDialog } from "../settings/settings-review-dialog";
import {
  catalogIntent,
  readCatalogResult,
  readDocumentCatalog,
  writeCatalogIntent,
  type DocumentCatalogIntent,
} from "./document-catalog";
import { validDigitalDocumentText } from "./document-publication";

type TranslationValues = { language: string; name: string; text: string };
type TranslationAction = "draft" | "publish";
const languages = ["tr", "en"] as const;

export function DocumentCatalogPanel({
  scope,
  document,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  document: DocumentDirectoryDocument;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const copy = t(($) => $.documents.contentCatalog, { returnObjects: true });
  const queries = useQueryClient();
  const id = useId();
  const formElement = useRef<HTMLFormElement>(null);
  const focusedAttempt = useRef(0);
  const [draft, setDraft] = useState<{ row?: ContentTemplateView; initial: TranslationValues }>();
  const [review, setReview] = useState<DocumentCatalogIntent>();
  const [accepted, setAccepted] = useState(false);
  const [saved, setSaved] = useState<DocumentCatalogIntent["request"]["action"]>();
  const form = useForm({
    defaultValues: draft?.initial ?? { name: "", text: "", language: "" },
    onSubmitMeta: { action: "draft" as TranslationAction },
    onSubmit: ({ value, meta }) => prepareTranslation(meta.action, value),
  });
  const attempts = useStore(form.store, (state) => state.submissionAttempts);
  const invalidField = useStore(form.store, (state) => {
    if (state.isSubmitting) return undefined;
    if (state.fieldMeta.name?.isValid === false) return "name";
    if (state.fieldMeta.text?.isValid === false) return "text";
    return undefined;
  });
  useEffect(() => {
    if (invalidField && attempts > focusedAttempt.current) {
      focusedAttempt.current = attempts;
      const control = formElement.current?.elements.namedItem(invalidField);
      if (control instanceof HTMLElement) control.focus();
    }
  }, [attempts, invalidField]);
  const organization = document.scope === "organization";
  const documentId = document.document_id!;
  // A newly published version can change the visible translation source while
  // this panel remains mounted; the new version must not reuse old catalog data.
  const key = [
    "native-document-catalog",
    scope,
    organization,
    documentId,
    document.latest_version?.version_id,
  ];
  const query = useQuery({
    queryKey: key,
    queryFn: (context) => readDocumentCatalog(scope, organization, documentId, context),
    retry: false,
    gcTime: 0,
  });
  const command = useMemberCommand({
    write: writeCatalogIntent,
    readResult: (intent: DocumentCatalogIntent, id) =>
      readIntoCurrentQuery(queries, key, () => readCatalogResult(intent, id)),
    onAccessLost,
    onRefresh: async () => {
      setSaved(review?.request.action);
      setDraft(undefined);
    },
  });
  useEffect(() => {
    onLockChange(command.locked);
    return () => onLockChange(false);
  }, [command.locked, onLockChange]);

  if (query.isPending) return <p role="status">{t(($) => $.platform.loading)}</p>;
  if (query.isError)
    return (
      <Alert variant="destructive">
        <AlertDescription className="space-y-2">
          <p>{copy.unread}</p>
          <Button variant="outline" onPress={() => void query.refetch()}>
            {t(($) => $.auth.retry)}
          </Button>
        </AlertDescription>
      </Alert>
    );
  const rows = query.data;
  const latest = document.latest_version?.version_id;
  const source = rows.find((row) => row.id === latest && row.source_version === latest);
  const translationLanguages = languages.filter((language) => language !== source?.language);
  const canEdit = !document.read_only && !command.locked && !command.unavailable;
  function openDraft(row?: ContentTemplateView) {
    const content = row?.content;
    focusedAttempt.current = 0;
    const initial = {
      language: row?.language ?? translationLanguages[0] ?? "",
      name: content && "name" in content ? content.name : document.name,
      text: content?.text ?? "",
    };
    setDraft({ row, initial });
    form.reset(initial);
  }
  function openReview(intent: DocumentCatalogIntent) {
    command.reset();
    setAccepted(false);
    setSaved(undefined);
    setReview(intent);
  }
  function prepareTranslation(
    action: TranslationAction,
    { language, name, text }: TranslationValues,
  ) {
    if (!canEdit || !draft || (!draft.row && !source)) return;
    const template = draft.row ?? source!;
    if (!("name" in template.content)) return;
    const sourceId = template.source_version;
    const version =
      draft.row?.version ??
      1 +
        rows.reduce(
          (max, row) =>
            row.source_version === sourceId && row.language === language
              ? Math.max(max, row.version)
              : max,
          0,
        );
    openReview(
      catalogIntent(
        scope,
        organization,
        documentId,
        sourceId,
        {
          language,
          version,
          rowId: draft.row?.id,
          revision: draft.row?.revision,
        },
        action,
        {
          ...template.content,
          name: name.trim(),
          language,
          text,
        },
      ),
    );
  }
  function prepareExisting(row: ContentTemplateView, action: "retire" | "invalidate") {
    openReview(
      catalogIntent(
        scope,
        organization,
        documentId,
        row.source_version,
        {
          language: row.language,
          version: row.version,
          rowId: row.id,
          revision: row.revision,
        },
        action,
      ),
    );
  }
  function close() {
    command.reset();
    setReview(undefined);
  }

  return (
    <div className="space-y-4">
      {rows.length ? (
        <Table aria-label={copy.title} scrollRegionLabel={copy.title} className="min-w-[48rem]">
          <TableHeader>
            <TableHead>{copy.content}</TableHead>
            <TableHead isRowHeader>{copy.code}</TableHead>
            <TableHead>{copy.channel}</TableHead>
            <TableHead>{copy.language}</TableHead>
            <TableHead>{copy.source}</TableHead>
            <TableHead>{copy.revision}</TableHead>
            <TableHead>{copy.status}</TableHead>
            <TableHead>{copy.actions}</TableHead>
          </TableHeader>
          <TableBody items={rows}>
            {(row) => (
              <TableRow id={row.id}>
                <TableCell className="max-w-40 font-medium whitespace-normal">
                  {"name" in row.content ? row.content.name : document.name}
                </TableCell>
                <TableCell className="whitespace-normal wrap-anywhere">{row.code}</TableCell>
                <TableCell>{copy.channelDocument}</TableCell>
                <TableCell>{row.language}</TableCell>
                <TableCell className="whitespace-normal wrap-anywhere">
                  {row.source_version === latest
                    ? document.latest_version?.version_label
                    : row.source_version}
                </TableCell>
                <TableCell>
                  {row.version} · {row.revision}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={
                      row.invalidated
                        ? "destructive-outline"
                        : row.state === "published" && !row.retired
                          ? "success"
                          : "secondary"
                    }
                  >
                    {row.invalidated
                      ? copy.invalidated
                      : row.retired
                        ? copy.retired
                        : row.state === "draft"
                          ? copy.draft
                          : copy.published}
                  </Badge>
                </TableCell>
                <TableCell focusMode="child">
                  <div className="flex flex-wrap gap-2">
                    {row.state === "draft" && "name" in row.content && (
                      <Button
                        isDisabled={!canEdit}
                        variant="outline"
                        size="sm"
                        onPress={() => openDraft(row)}
                      >
                        {copy.edit}
                      </Button>
                    )}
                    {row.state === "published" && !row.retired && (
                      <Button
                        isDisabled={!canEdit}
                        variant="outline"
                        size="sm"
                        onPress={() => prepareExisting(row, "retire")}
                      >
                        {copy.action.retire}
                      </Button>
                    )}
                    {row.state === "published" && !row.invalidated && (
                      <Button
                        isDisabled={!canEdit}
                        variant="outline"
                        size="sm"
                        onPress={() => prepareExisting(row, "invalidate")}
                      >
                        {copy.action.invalidate}
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      ) : (
        <p>{copy.empty}</p>
      )}
      {source && "name" in source.content && !draft && translationLanguages.length > 0 && (
        <Button isDisabled={!canEdit} variant="outline" onPress={() => openDraft()}>
          {copy.newTranslation}
        </Button>
      )}
      {draft && (
        <form
          ref={formElement}
          aria-labelledby={`${id}-translation`}
          className="grid max-w-xl gap-3 rounded-md border p-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void form.handleSubmit({ action: "draft" });
          }}
        >
          <h2 id={`${id}-translation`} className="font-semibold">
            {copy.translation}
          </h2>
          <form.Field name="language">
            {(field) => (
              <Field>
                <FieldLabel htmlFor={`${id}-lang`}>{copy.language}</FieldLabel>
                <NativeSelect
                  id={`${id}-lang`}
                  value={field.state.value}
                  disabled={!canEdit || !!draft.row}
                  onChange={(event) => field.handleChange(event.target.value)}
                >
                  {(draft.row ? [field.state.value] : translationLanguages).map((language) => (
                    <NativeSelectOption key={language} value={language}>
                      {language}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
          </form.Field>
          <form.Field
            name="name"
            validators={{
              onSubmit: z
                .string()
                .trim()
                .refine(
                  (value) => {
                    const length = Array.from(value).length;
                    return length > 0 && length <= 200;
                  },
                  t(($) => $.documents.requiredDigitalName),
                ),
            }}
          >
            {(field) => (
              <Field data-invalid={!field.state.meta.isValid}>
                <FieldLabel htmlFor={`${id}-name`}>{copy.name}</FieldLabel>
                <Input
                  id={`${id}-name`}
                  name={field.name}
                  value={field.state.value}
                  disabled={!canEdit}
                  required
                  aria-invalid={!field.state.meta.isValid}
                  aria-describedby={field.state.meta.isValid ? undefined : `${id}-name-error`}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError id={`${id}-name-error`} errors={field.state.meta.errors} />
              </Field>
            )}
          </form.Field>
          <form.Field
            name="text"
            validators={{
              onSubmit: z.string().refine(
                validDigitalDocumentText,
                t(($) => $.documents.requiredDigitalText),
              ),
            }}
          >
            {(field) => (
              <Field data-invalid={!field.state.meta.isValid}>
                <FieldLabel htmlFor={`${id}-text`}>
                  {t(($) => $.documents.formatDigital)}
                </FieldLabel>
                <Textarea
                  id={`${id}-text`}
                  name={field.name}
                  value={field.state.value}
                  disabled={!canEdit}
                  rows={6}
                  required
                  aria-invalid={!field.state.meta.isValid}
                  aria-describedby={field.state.meta.isValid ? undefined : `${id}-text-error`}
                  onChange={(event) => field.handleChange(event.target.value)}
                />
                <FieldError id={`${id}-text-error`} errors={field.state.meta.errors} />
              </Field>
            )}
          </form.Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              isDisabled={!canEdit}
              onPress={() => setDraft(undefined)}
            >
              {t(($) => $.settings.discard)}
            </Button>
            <Button type="submit" variant="outline" isDisabled={!canEdit}>
              {copy.action.draft}
            </Button>
            <Button
              type="button"
              isDisabled={!canEdit}
              onPress={() => void form.handleSubmit({ action: "publish" })}
            >
              {copy.action.publish}
            </Button>
          </div>
        </form>
      )}
      {saved && <p role="status">{copy.result[saved]}</p>}
      {review && (
        <SettingsReviewDialog
          open
          title={copy.action[review.request.action]}
          description={copy.effect[review.request.action]}
          rows={[
            {
              id: review.request.code,
              title: document.name,
              detail: `${review.request.code} · ${review.sourceId} · ${review.request.language} · ${review.request.version}`,
            },
          ]}
          accepted={accepted}
          onAccepted={setAccepted}
          onClose={close}
          locked={command.locked}
          onApply={command.state === "ready" ? () => void command.start(review) : undefined}
          recoveryActions={
            <EventCommandNotice command={command} receiptAvailable={false} onReload={close} />
          }
        />
      )}
    </div>
  );
}
