import { useEffect, useRef, useState, type ReactNode } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type {
  DigitalDocumentContent,
  ManagedDocumentType,
  UploadRef,
} from "@ftksaas/api-contracts";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { useRemaining } from "../../lib/remaining-time";
import type { ClientScope } from "../../lib/scoped-backend";
import { EventCommandNotice } from "../events/event-command-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { currentVersion, type DocumentSource } from "./document-directory";
import {
  documentNameFromFile,
  fileProblem,
  isDocumentTextTooLong,
  nextVersionLabel,
  publicationReady,
  type DocumentFileProblem,
} from "./document-draft";
import type { DocumentFact } from "./document-fact-list";
import {
  completeIntent,
  documentReceipt,
  prepareUpload,
  previewPublication,
  publicationIntent,
  readComplete,
  readPublication,
  transferUpload,
  uploadIntent,
  writeComplete,
  writePublication,
  type PublicationPreview,
  type UploadIntent,
} from "./document-publication";
import { DocumentSheet, type DocumentDraft } from "./document-sheet";
import { DocumentContentDisclosure, DocumentVersionContent } from "./document-version-content";

type DocumentFormValues = { draft: DocumentDraft; file: File | undefined };

function PreviewRemaining({ until, onEnd }: { until: string; onEnd: () => void }) {
  return useRemaining(until, onEnd).text;
}

export function DocumentEditor({
  scope,
  target,
  digital,
  initialText,
  formatKnown,
  level,
  totalMembers,
  versionLabels = [],
  usedTypes = [],
  history,
  onClose,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  target?: DocumentSource;
  /** Güncel sürümün üyeye gösterilen metni; dosya belgesinde yoktur. */
  digital?: DigitalDocumentContent;
  initialText?: string;
  /** Belgenin dosya mı metin mi olduğu okunduysa yeni sürümde biçim değişmez. */
  formatKnown: boolean;
  level: "center" | "organization";
  totalMembers?: number;
  versionLabels?: string[];
  /** Organizasyonda başka bir belgesi olan ortak türler. */
  usedTypes?: ManagedDocumentType[];
  history?: ReactNode;
  onClose: () => void;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
  onRefresh: (publishedScope: "center" | "organization") => Promise<void>;
}) {
  const { t } = useTranslation();
  const mode = target?.kind === "document" ? "version" : target ? "draft" : "new";
  const published = target ? currentVersion(target) : undefined;
  const [preview, setPreview] = useState<PublicationPreview>(),
    [reviewed, setReviewed] = useState(false),
    [stale, setStale] = useState<"changed" | "expired">(),
    [problem, setProblem] = useState<DocumentFileProblem>();
  const [canVerify, setCanVerify] = useState(false);
  const [busy, setBusy] = useState(false),
    [unknownUpload, setUnknownUpload] = useState(false),
    [error, setError] = useState(false);
  const upload = useRef<UploadIntent | undefined>(undefined),
    prepared = useRef<UploadRef | undefined>(undefined),
    ready = useRef<string | undefined>(
      target?.kind === "unpublished_file" &&
        target.state === "ready_unpublished" &&
        !target.read_only
        ? target.file_id!
        : undefined,
    ),
    executing = useRef(false),
    mounted = useRef(true);
  const completion = useMemberCommand({
    write: writeComplete,
    readReceipt: documentReceipt,
    readResult: readComplete,
    onAccessLost,
    onRefresh: async (fileId) => {
      ready.current = fileId;
      setUnknownUpload(false);
      // File completion is a separate native write. Its ready-unpublished
      // directory state must also be visible if preview/publication stops here.
      await onRefresh(upload.current?.request.center_id === null ? "organization" : "center");
    },
  });
  const publication = useMemberCommand({
    write: writePublication,
    readReceipt: documentReceipt,
    readResult: readPublication,
    onAccessLost,
    onRefresh: (result) => onRefresh(result.publishedScope),
  });
  const locked = busy || unknownUpload || completion.locked || publication.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useBlocker({
    shouldBlockFn: () => unknownUpload || executing.current,
    enableBeforeUnload: unknownUpload || busy,
    disabled: !unknownUpload && !busy,
  });
  const terminal = completion.unavailable || publication.unavailable;
  const requirements = target?.latest_version?.requirements ?? [];
  const defaults: DocumentFormValues = {
    draft: {
      name: target?.name ?? "",
      format: digital ? "digital" : "file",
      digitalText: initialText ?? digital?.text ?? "",
      gates: [...new Set(requirements.map((row) => row.gate))],
      renewedAcceptance: true,
      level,
      type: target?.document_type ?? undefined,
    },
    file: undefined,
  };
  const readyDraft = !!target && mode === "draft";
  const form = useForm({
    defaultValues: defaults,
    onSubmit: ({ value }) => review(value),
  });
  const { draft, file } = useStore(form.store, (state) => state.values);
  const valid = publicationReady(draft, !!file || (readyDraft && !problem));
  function change(next: DocumentDraft, nextFile: File | undefined) {
    if (locked || terminal) return;
    if (
      next.name !== draft.name ||
      nextFile !== file ||
      next.format !== draft.format ||
      next.level !== draft.level
    ) {
      upload.current = undefined;
      prepared.current = undefined;
      setCanVerify(false);
      // Yeni dosya seçilmedikçe taslağın yüklenmiş dosyası kullanılır.
      ready.current = readyDraft && !nextFile ? target.file_id! : undefined;
      completion.reset();
    }
    publication.reset();
    form.setFieldValue("draft", next);
    form.setFieldValue("file", next.format === "file" ? nextFile : undefined);
    if (next.format !== draft.format) setProblem(undefined);
    setError(false);
    if (preview) setStale("changed");
    setPreview(undefined);
    setReviewed(false);
  }
  function chooseFile(next: File | undefined) {
    if (locked || terminal) return;
    const found = next ? fileProblem(next) : undefined;
    setProblem(found);
    const accepted = next && !found ? next : undefined;
    change(
      accepted && !draft.name.trim() ? { ...draft, name: documentNameFromFile(accepted) } : draft,
      accepted,
    );
  }
  async function complete() {
    if (!upload.current || !prepared.current) return;
    await completion.start(completeIntent(upload.current, prepared.current));
  }
  async function review({ draft, file }: DocumentFormValues, verifyOnly = false) {
    if (!publicationReady(draft, !!file || !!ready.current)) return;
    if (executing.current || completion.locked || publication.locked || terminal) return;
    const isDigital = draft.format === "digital";
    const name = draft.name.trim();
    executing.current = true;
    setBusy(true);
    setError(false);
    setStale(undefined);
    setPreview(undefined);
    setReviewed(false);
    let transferStarted = false;
    try {
      if (!isDigital && !ready.current) {
        if (!upload.current)
          upload.current = await uploadIntent(scope, draft.name, file!, draft.level);
        if (!verifyOnly) {
          setUnknownUpload(true);
          prepared.current = await prepareUpload(upload.current);
          if (mounted.current) setCanVerify(true);
          transferStarted = true;
          await transferUpload(upload.current, prepared.current);
        }
        if (!mounted.current) return;
        setUnknownUpload(false);
        await complete();
      }
      if (!mounted.current || (!isDigital && !ready.current)) return;
      const result = await previewPublication({
        scope,
        ...(isDigital
          ? {
              digitalContent: {
                name,
                language: digital?.language ?? "tr",
                text: draft.digitalText,
                template_id: "document.text",
                template_version: "1",
              },
            }
          : { fileId: ready.current! }),
        versionLabel: nextVersionLabel((published ?? 0) + 1, versionLabels),
        gates: draft.gates,
        renewedAcceptance: draft.renewedAcceptance,
        documentId: target?.document_id ?? undefined,
        level: draft.level,
        type: draft.type,
        baseRequirements: target?.latest_version?.requirements ?? undefined,
      });
      if (mounted.current) {
        setPreview(result);
        setReviewed(false);
      }
    } catch (cause) {
      if (!mounted.current) return;
      if (onAccessLost(cause)) {
        setUnknownUpload(false);
        return;
      }
      if (
        !transferStarted &&
        cause instanceof BackendError &&
        !cause.retryable &&
        ![
          "OPERATION_IN_PROGRESS",
          "IDEMPOTENCY_PAYLOAD_MISMATCH",
          "OPERATION_RESULT_EXPIRED",
        ].includes(cause.code)
      )
        setUnknownUpload(false);
      setError(true);
    } finally {
      executing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function publish() {
    if (!preview || locked || terminal || executing.current) return;
    executing.current = true;
    setBusy(true);
    setError(false);
    try {
      const intent = await publicationIntent(preview.target, preview, reviewed);
      if (mounted.current) await publication.start(intent);
    } catch (cause) {
      if (mounted.current && !onAccessLost(cause)) {
        setPreview(undefined);
        setReviewed(false);
        setError(true);
      }
    } finally {
      executing.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function reload() {
    if (!locked) {
      completion.reset();
      publication.reset();
      setPreview(undefined);
      setReviewed(false);
      setError(false);
      setStale(undefined);
    }
  }
  const saved = publication.state === "saved";
  useCompletion(
    saved
      ? mode === "version"
        ? t(($) => $.documents.publishedVersion, {
            name: draft.name,
            version: ((published ?? 0) + 1).toString(),
          })
        : t(($) => $.documents.published, { name: draft.name })
      : undefined,
    onClose,
  );
  // Etki görünürken süren iş yayındır; öncesinde dosya yüklemesi ve etki okumasıdır.
  const working = busy || completion.busy || publication.busy;

  const count = (value: number) => value.toLocaleString("tr-TR");
  function impact(source: PublicationPreview): DocumentFact[] {
    const affected = (type: string) =>
      source.affected.filter((row) => row.subject.type === type).length;
    const reservations = affected("reservations");
    const registrations = affected("event_registrations");
    // Ortak belgenin etkisi bütün merkezleri kapsar; dizin sayıları yalnız seçili merkezindir.
    const shared = level === "organization" ? source : undefined;
    const total = shared?.active_members ?? totalMembers ?? 0;
    const members =
      shared?.pending_members !== undefined
        ? shared.pending_members
        : target?.kind === "document"
          ? draft.renewedAcceptance
            ? target.required_members
            : target.pending_members
          : total;
    return [
      {
        id: "members",
        title: t(($) => $.documents.impactRows.members),
        value:
          total >= members && total > 0
            ? `${count(members)} / ${count(total)}`
            : target?.kind === "document"
              ? count(members)
              : t(($) => $.documents.impactRows.membersAll),
        hint:
          mode !== "version"
            ? t(($) => $.documents.impactRows.membersNew)
            : draft.renewedAcceptance
              ? t(($) => $.documents.impactRows.membersRenewed)
              : t(($) => $.documents.impactRows.membersKept),
      },
      {
        id: "reservations",
        title: t(($) => $.documents.impactRows.reservations),
        value: count(reservations),
        hint:
          reservations ||
          draft.gates.some((gate) => gate === "reservation" || gate === "attendance")
            ? t(($) => $.documents.impactRows.reservationsKept)
            : t(($) => $.documents.impactRows.reservationsUntouched, {
                gates: new Intl.ListFormat("tr-TR", { type: "conjunction" })
                  .format(draft.gates.map((gate) => t(($) => $.documents.gates[gate])))
                  .toLocaleLowerCase("tr-TR"),
              }),
      },
      ...(registrations
        ? [
            {
              id: "registrations",
              title: t(($) => $.documents.impactRows.registrations),
              value: count(registrations),
              hint: t(($) => $.documents.impactRows.registrationsKept),
            },
          ]
        : []),
      {
        id: "validity",
        title: t(($) => $.documents.impactRows.validity),
        value: (
          <PreviewRemaining
            until={source.preview.expires_at}
            onEnd={() => {
              if (executing.current || publication.state !== "ready") return;
              setPreview(undefined);
              setReviewed(false);
              setStale("expired");
            }}
          />
        ),
        hint: t(($) => $.documents.impactRows.validityHint),
      },
    ];
  }
  return (
    <DocumentSheet
      draft={draft}
      onDraft={(value) => change(value, file)}
      onFile={chooseFile}
      fileInfo={
        file
          ? t(($) => $.documents.fileInfo, {
              name: file.name,
              size: count(Math.max(1, Math.round(file.size / 1024))),
            })
          : readyDraft && !problem
            ? target.name
            : undefined
      }
      mode={mode}
      currentVersion={published}
      fixedFormat={mode === "draft" || (mode === "version" && formatKnown)}
      fixedType={!!target?.document_type}
      usedTypes={usedTypes}
      draftContent={
        readyDraft &&
        !file &&
        !target.read_only &&
        target.file_id && (
          <DocumentContentDisclosure label={t(($) => $.documents.draftContent)}>
            <DocumentVersionContent
              scope={scope}
              level={level}
              selector={{ draft_file_id: target.file_id }}
            />
          </DocumentContentDisclosure>
        )
      }
      history={history}
      impact={preview && impact(preview)}
      blocked={preview?.preview.blockers.length ? t(($) => $.documents.blocked) : undefined}
      stale={
        stale && (stale === "expired" ? t(($) => $.documents.expired) : t(($) => $.documents.stale))
      }
      error={
        problem
          ? t(($) => $.documents.fileErrors[problem])
          : draft.format === "digital" && isDocumentTextTooLong(draft.digitalText)
            ? t(($) => $.documents.digitalTooLong)
            : error || terminal
              ? t(($) => $.documents.operationError)
              : undefined
      }
      reviewed={reviewed}
      valid={valid}
      canPublish={preview?.preview.blockers.length === 0}
      onReviewed={setReviewed}
      onPreview={() => void form.handleSubmit()}
      onPublish={() => void publish()}
      onClose={onClose}
      locked={locked}
      pending={working ? (preview ? "publish" : "preview") : undefined}
      readOnly={terminal || saved}
      notice={
        <>
          {/* Hedefte başarılı adımlar bildirim göstermez; yalnız karar gerektiren durumlar yazılır. */}
          {!["writing", "saved"].includes(completion.state) && !completion.busy && (
            <EventCommandNotice command={completion} onReload={reload} />
          )}
          {!["writing", "saved"].includes(publication.state) && !publication.busy && (
            <EventCommandNotice command={publication} onReload={reload} />
          )}
          {unknownUpload && (
            <Alert>
              <AlertDescription>
                <p role="status">{t(($) => $.documents.uploadUnknown)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    isDisabled={busy}
                    variant="outline"
                    onPress={() => {
                      void review({ draft, file });
                    }}
                  >
                    {t(($) => $.studio.retrySameRequest)}
                  </Button>
                  {canVerify && (
                    <Button
                      isDisabled={busy}
                      variant="outline"
                      onPress={() => {
                        void review({ draft, file }, true);
                      }}
                    >
                      {t(($) => $.documents.verifyUpload)}
                    </Button>
                  )}
                </div>
              </AlertDescription>
            </Alert>
          )}
        </>
      }
    />
  );
}
