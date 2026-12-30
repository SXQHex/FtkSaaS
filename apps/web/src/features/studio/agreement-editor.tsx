import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { XIcon } from "lucide-react";
import { BackendError } from "../../lib/backend";
import { showCompletionNotice } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import type { AgreementVersionView, ProductView } from "@ftksaas/api-contracts";
import type { StudioScope } from "./studio";
import type { StudioViewData, StudioInstructor } from "./studio-view";
import {
  agreementDraft,
  agreementIntent,
  publishAgreement,
  readAgreementProducts,
  type AgreementDraft,
  type AgreementIntent,
} from "./agreement";
import { readStudioAgreements } from "./studio-reads";
import { AgreementTermsFields } from "./agreement-terms-fields";
import { agreementFee } from "./studio-data";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect } from "@ftksaas/ui/components/native-select";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Skeleton } from "@ftksaas/ui/components/skeleton";

type Notice =
  | "loading"
  | "ready"
  | "read-error"
  | "invalid"
  | "approval-required"
  | "unknown"
  | "conflict"
  | "rejected"
  | "saved-unread";
export function StudioAgreementEditor({
  scope,
  timezone: preferredTimezone,
  selectedId,
  personId,
  data,
  onRefresh,
  onClose,
  onLockChange,
}: {
  scope: StudioScope;
  timezone?: string;
  selectedId?: string;
  personId?: string;
  data: Pick<StudioViewData, "disciplines"> & {
    instructors: Pick<StudioInstructor, "id" | "name">[];
  };
  onRefresh: () => Promise<void>;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const [draft, setDraft] = useState<AgreementDraft>();
  const [draftTimezone, setDraftTimezone] = useState<string>();
  const timezone = draftTimezone ?? preferredTimezone;
  const [dateErrors, setDateErrors] = useState<Partial<Record<"from" | "until", string>>>({});
  const [base, setBase] = useState<AgreementVersionView>();
  const [history, setHistory] = useState<AgreementVersionView[]>([]);
  const [historyPerson, setHistoryPerson] = useState("");
  const [historyError, setHistoryError] = useState(false);
  const latestPerson = useRef("");
  const [products, setProducts] = useState<ProductView[]>([]);
  const [productsBusy, setProductsBusy] = useState(false);
  const [productsError, setProductsError] = useState(false);
  const [notice, setNotice] = useState<Notice>("loading");
  const [busy, setBusy] = useState(false);
  const [mutating, setMutating] = useState(false);
  const pending = useRef<AgreementIntent | undefined>(undefined);
  const acknowledged = useRef<string | undefined>(undefined);
  const lock = useRef(false);
  const productsLock = useRef(false);
  const mounted = useRef(true);
  const summary = useRef<HTMLDivElement>(null);
  const preventClose = mutating || notice === "unknown" || notice === "saved-unread";
  const superseded = Boolean(base && history.some((item) => item.supersedes_id === base.id));
  const editable =
    !busy && !superseded && ["ready", "invalid", "approval-required"].includes(notice);
  const { accountId, orgId, centerId } = scope;
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    async function start() {
      if (!timezone) return;
      const versions = personId
        ? await readStudioAgreements(
            { accountId, orgId, centerId },
            personId,
            undefined,
            controller.signal,
          )
        : [];
      const selected = selectedId ? versions.find((item) => item.id === selectedId) : undefined;
      if (selectedId && !selected) throw new Error("STUDIO_UNAVAILABLE");
      const next = await agreementDraft(timezone, selected);
      if (!controller.signal.aborted && mounted.current) {
        setDraftTimezone(timezone);
        setBase(selected);
        setHistory(versions);
        setHistoryPerson(personId ?? "");
        setDraft({ ...next, personId: next.personId || personId || "" });
        setNotice("ready");
      }
    }
    void start().catch(() => {
      if (!controller.signal.aborted && mounted.current) setNotice("read-error");
    });
    return () => {
      controller.abort();
    };
  }, [accountId, orgId, centerId, personId, selectedId, timezone]);
  useEffect(() => {
    onLockChange(preventClose);
    return () => onLockChange(false);
  }, [preventClose, onLockChange]);
  useBlocker({
    shouldBlockFn: () => Boolean(pending.current),
    enableBeforeUnload: preventClose,
    disabled: !preventClose,
  });
  function close() {
    if (preventClose || pending.current || acknowledged.current) return;
    mounted.current = false;
    onClose();
  }
  function change(patch: Partial<AgreementDraft>) {
    if (editable) {
      if ("from" in patch || "until" in patch) setDateErrors({});
      setDraft((current) =>
        current
          ? {
              ...current,
              ...patch,
              accepted: "accepted" in patch ? Boolean(patch.accepted) : false,
            }
          : current,
      );
    }
  }
  async function choosePredecessor(id: string) {
    if (lock.current || preventClose || !timezone) return;
    const selected = id ? history.find((item) => item.id === id) : undefined;
    if (id && (!selected || history.some((item) => item.supersedes_id === id))) return;
    lock.current = true;
    setBusy(true);
    try {
      const next = await agreementDraft(timezone, selected);
      if (mounted.current) {
        setBase(selected);
        setDateErrors({});
        setDraft({ ...next, personId: selected?.person_id ?? historyPerson });
        setNotice("ready");
        requestAnimationFrame(() => summary.current?.focus());
      }
    } catch {
      if (mounted.current) setNotice("read-error");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function selectPerson(id: string) {
    change({ personId: id });
    latestPerson.current = id;
    setHistory([]);
    setHistoryPerson("");
    setHistoryError(false);
    if (!id) return;
    try {
      const versions = await readStudioAgreements(scope, id);
      if (!mounted.current || latestPerson.current !== id) return;
      setHistory(versions);
      setHistoryPerson(id);
    } catch {
      if (mounted.current && latestPerson.current === id) setHistoryError(true);
    }
  }
  async function loadHistory() {
    if (lock.current || preventClose) return;
    const target = draft?.personId || personId;
    lock.current = true;
    setBusy(true);
    try {
      if (!timezone) throw new Error("STUDIO_UNAVAILABLE");
      const versions = target ? await readStudioAgreements(scope, target) : [];
      const currentBase = base
        ? versions.find((item) => item.id === base.id)
        : !draft && selectedId
          ? versions.find((item) => item.id === selectedId)
          : undefined;
      if ((base || (!draft && selectedId)) && !currentBase) throw new Error("STUDIO_UNAVAILABLE");
      const next = await agreementDraft(timezone, currentBase);
      await onRefresh();
      if (!mounted.current) return;
      setHistory(versions);
      setHistoryPerson(target ?? "");
      setBase(currentBase);
      setHistoryError(false);
      setDateErrors({});
      setDraft({ ...next, personId: currentBase?.person_id ?? target ?? "" });
      setNotice("ready");
    } catch {
      if (mounted.current) setNotice("read-error");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function loadProducts() {
    if (productsLock.current || !editable) return;
    productsLock.current = true;
    setProductsBusy(true);
    setProductsError(false);
    try {
      const items = await readAgreementProducts(scope);
      if (mounted.current) setProducts(items);
    } catch {
      if (mounted.current) setProductsError(true);
    } finally {
      productsLock.current = false;
      if (mounted.current) setProductsBusy(false);
    }
  }
  async function finishRead() {
    const current = pending.current;
    if (!current || !acknowledged.current) return;
    const versions = await readStudioAgreements(scope, current.payload.person_id);
    const published = versions.find(
      (item) =>
        item.id === acknowledged.current &&
        item.discipline_id === current.payload.discipline_id &&
        item.format === current.payload.format,
    );
    if (!published) throw new Error("STUDIO_UNAVAILABLE");
    if (!mounted.current) return;
    await onRefresh();
    if (mounted.current) {
      pending.current = undefined;
      acknowledged.current = undefined;
      showCompletionNotice(
        t(($) => $.studio.completed.agreement, {
          name:
            data.instructors.find((item) => item.id === published.person_id)?.name ??
            t(($) => $.studio.instructor),
          version: published.version,
          date: displayDateTime({
            dateStyle: "medium",
            timeZone: timezone,
          }).format(new Date(published.valid.starts_at)),
        }),
      );
      onClose();
    }
  }
  async function write(newDraft?: AgreementDraft) {
    if (lock.current || acknowledged.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (newDraft) {
        if (!editable || !timezone) return;
        setDateErrors({});
        try {
          pending.current = await agreementIntent(scope, newDraft, timezone, base);
        } catch (error) {
          if (mounted.current) {
            setNotice(
              error instanceof Error && error.message === "AGREEMENT_APPROVAL_REQUIRED"
                ? "approval-required"
                : "invalid",
            );
            const errors: Partial<Record<"from" | "until", string>> = {};
            for (const issue of error instanceof z.ZodError ? error.issues : []) {
              const field = issue.path[0];
              if (field !== "from" && field !== "until") continue;
              errors[field] =
                issue.message === "from"
                  ? t(($) => $.studio.agreementStartAfterPrevious)
                  : issue.message === "until"
                    ? t(($) => $.studio.agreementEndAfterStart)
                    : t(($) => $.studio.agreementTimeInvalid);
            }
            setDateErrors(errors);
            const field = errors.from ? "from" : errors.until ? "until" : undefined;
            requestAnimationFrame(() => {
              if (field) document.getElementById(`agreement-${field}`)?.focus();
              else summary.current?.focus();
            });
          }
          return;
        }
      }
      if (!pending.current || !mounted.current) return;
      setMutating(true);
      acknowledged.current = await publishAgreement(pending.current);
      await finishRead();
    } catch (error) {
      if (!mounted.current) return;
      if (acknowledged.current) setNotice("saved-unread");
      else if (
        (error instanceof BackendError &&
          error.code !== "TRANSPORT_ERROR" &&
          (!error.retryable || error.code === "VERSION_CONFLICT")) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        pending.current = undefined;
        setNotice(
          error instanceof BackendError && error.code === "VERSION_CONFLICT"
            ? "conflict"
            : "rejected",
        );
      } else setNotice("unknown");
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        setMutating(false);
      }
    }
  }
  async function retryRead() {
    if (!acknowledged.current) {
      await loadHistory();
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await finishRead();
    } catch {
      if (mounted.current) setNotice("saved-unread");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const message =
    notice === "loading"
      ? t(($) => $.studio.loading)
      : notice === "read-error"
        ? t(($) => $.studio.resourceReadError)
        : notice === "invalid"
          ? t(($) => $.studio.agreementInvalid)
          : notice === "approval-required"
            ? t(($) => $.studio.agreementApprovalRequired)
            : notice === "unknown"
              ? t(($) => $.studio.resourceUnknown)
              : notice === "conflict"
                ? t(($) => $.studio.agreementConflict)
                : notice === "rejected"
                  ? t(($) => $.studio.agreementRejected)
                  : notice === "saved-unread"
                    ? t(($) => $.studio.agreementSavedUnread)
                    : superseded
                      ? t(($) => $.studio.agreementSuperseded)
                      : undefined;
  const choosesPredecessor =
    history.length > 0 &&
    draft?.personId === historyPerson &&
    (!selectedId || superseded || base?.id !== selectedId);
  const chain = base
    ? history
        .filter((item) => item.discipline_id === base.discipline_id && item.format === base.format)
        .sort((left, right) => right.version - left.version)
    : [];
  const showDay = (instant: string) =>
    displayDateTime({ dateStyle: "medium", timeZone: timezone }).format(new Date(instant));
  const formatName = (format: string) =>
    format === "group" ? t(($) => $.studio.groupLesson) : t(($) => $.studio.privateLesson);
  const disciplineName = (id: string) =>
    data.disciplines.find((item) => item.id === id)?.name ??
    t(($) => $.studio.unavailableDiscipline);
  return (
    <Sheet
      isOpen
      showCloseButton={false}
      isDismissable={!preventClose}
      isKeyboardDismissDisabled={preventClose}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetHeader className="relative pr-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em] break-words">
          {(personId &&
            data.instructors.find((item) => item.id === (draft?.personId ?? personId))?.name) ??
            t(($) => $.studio.prepareAgreement)}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {base
            ? `${t(($) => $.studio.agreementCurrent, {
                model: t(($) => $.studio.payModels[base.terms.model]),
                fee: agreementFee(base.terms),
                version: base.version,
              })} · ${disciplineName(base.discipline_id)} · ${formatName(base.format)}`
            : t(($) => $.studio.agreementSheetDescription)}
        </SheetDescription>
        <SheetClose
          className="absolute top-4 right-5"
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.studio.close)}
          isDisabled={preventClose}
        >
          <XIcon />
        </SheetClose>
      </SheetHeader>
      <form
        id="studio-agreement"
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        aria-label={t(($) => $.studio.prepareAgreement)}
        aria-busy={busy}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (draft && editable && event.currentTarget.reportValidity()) void write(draft);
        }}
      >
        <FieldGroup className="gap-4">
          {message && (
            <Alert
              ref={summary}
              tabIndex={-1}
              role="status"
              variant={
                [
                  "invalid",
                  "approval-required",
                  "unknown",
                  "conflict",
                  "rejected",
                  "read-error",
                ].includes(notice)
                  ? "destructive"
                  : "default"
              }
            >
              <AlertDescription className="flex flex-col items-start gap-3">
                {message}
                {notice === "unknown" ? (
                  <Button
                    variant="outline"
                    isDisabled={busy}
                    onPress={() => {
                      void write();
                    }}
                  >
                    {t(($) => $.studio.retrySameRequest)}
                  </Button>
                ) : (
                  ["read-error", "conflict", "rejected", "saved-unread"].includes(notice) && (
                    <Button
                      variant="outline"
                      isDisabled={busy}
                      onPress={() => {
                        void retryRead();
                      }}
                    >
                      {notice === "conflict" || notice === "rejected"
                        ? t(($) => $.studio.loadLatest)
                        : t(($) => $.studio.retryRead)}
                    </Button>
                  )
                )}
              </AlertDescription>
            </Alert>
          )}
          {!draft && notice === "loading" && <Skeleton className="h-44 w-full" />}
          {draft && (
            <>
              {!base && (
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-person">
                    {t(($) => $.studio.instructor)}
                  </FieldLabel>
                  <NativeSelect
                    id="agreement-person"
                    name="personId"
                    className="w-full"
                    value={draft.personId}
                    disabled={!editable}
                    required
                    onChange={(event) => {
                      void selectPerson(event.target.value);
                    }}
                  >
                    <option value="">{t(($) => $.studio.chooseInstructor)}</option>
                    {data.instructors.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              )}
              {historyError && (
                <Button
                  variant="outline"
                  isDisabled={!editable}
                  onPress={() => {
                    void selectPerson(draft.personId);
                  }}
                >
                  {t(($) => $.studio.loadAgreementVersions)}
                </Button>
              )}
              {choosesPredecessor && (
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-predecessor">
                    {t(($) => $.studio.agreementPredecessor)}
                  </FieldLabel>
                  <NativeSelect
                    id="agreement-predecessor"
                    name="predecessor"
                    className="w-full"
                    value={base?.id ?? ""}
                    disabled={
                      busy ||
                      preventClose ||
                      !["ready", "invalid", "approval-required"].includes(notice)
                    }
                    onChange={(event) => {
                      void choosePredecessor(event.target.value);
                    }}
                  >
                    <option value="">{t(($) => $.studio.newAgreementChain)}</option>
                    {history.map((item) => (
                      <option
                        key={item.id}
                        value={item.id}
                        disabled={history.some((next) => next.supersedes_id === item.id)}
                      >
                        {t(($) => $.studio.agreementVersionChoice, {
                          version: item.version,
                          discipline: disciplineName(item.discipline_id),
                          format: formatName(item.format),
                        })}
                      </option>
                    ))}
                  </NativeSelect>
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.predecessorResetsDraft)}
                  </FieldDescription>
                </Field>
              )}
              <FieldSet disabled={!editable} className="gap-4">
                <FieldLegend className="sr-only">{t(($) => $.studio.agreementTerms)}</FieldLegend>
                {!base && (
                  <>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="agreement-discipline">
                        {t(($) => $.studio.discipline)}
                      </FieldLabel>
                      <NativeSelect
                        id="agreement-discipline"
                        name="disciplineId"
                        className="w-full"
                        required
                        value={draft.disciplineId}
                        onChange={(event) => change({ disciplineId: event.target.value })}
                      >
                        <option value="">{t(($) => $.studio.chooseDiscipline)}</option>
                        {data.disciplines.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="agreement-format">
                        {t(($) => $.studio.lessonFormat)}
                      </FieldLabel>
                      <NativeSelect
                        id="agreement-format"
                        name="format"
                        className="w-full"
                        required
                        value={draft.format}
                        onChange={(event) => change({ format: event.target.value })}
                      >
                        <option value="">{t(($) => $.studio.choose)}</option>
                        <option value="group">{t(($) => $.studio.groupLesson)}</option>
                        <option value="private">{t(($) => $.studio.privateLesson)}</option>
                      </NativeSelect>
                    </Field>
                  </>
                )}
                <AgreementTermsFields
                  value={draft.terms}
                  onChange={(terms) => change({ terms })}
                  disabled={!editable}
                  products={products}
                  loadingProducts={productsBusy}
                  productsError={productsError}
                  onLoadProducts={() => {
                    void loadProducts();
                  }}
                />
                <FieldGroup className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
                  <Field className="gap-1">
                    <FieldLabel htmlFor="agreement-from">
                      {t(($) => $.studio.effectiveDate)}
                    </FieldLabel>
                    <Input
                      id="agreement-from"
                      name="from"
                      type="datetime-local"
                      aria-invalid={Boolean(dateErrors.from)}
                      aria-describedby={dateErrors.from ? "agreement-from-error" : undefined}
                      value={draft.from}
                      onChange={(event) => change({ from: event.target.value })}
                      required
                    />
                    {dateErrors.from && (
                      <FieldError id="agreement-from-error">{dateErrors.from}</FieldError>
                    )}
                  </Field>
                  <Field className="gap-1">
                    <FieldLabel htmlFor="agreement-until">
                      {t(($) => $.studio.agreementValidUntil)}
                    </FieldLabel>
                    <Input
                      id="agreement-until"
                      name="until"
                      type="datetime-local"
                      aria-invalid={Boolean(dateErrors.until)}
                      aria-describedby={dateErrors.until ? "agreement-until-error" : undefined}
                      value={draft.until}
                      onChange={(event) => change({ until: event.target.value })}
                      required
                    />
                    {dateErrors.until && (
                      <FieldError id="agreement-until-error">{dateErrors.until}</FieldError>
                    )}
                  </Field>
                </FieldGroup>
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-reason">
                    {t(($) => $.studio.publishReason)}
                  </FieldLabel>
                  <Textarea
                    id="agreement-reason"
                    name="reason"
                    required
                    value={draft.reason}
                    onChange={(event) => change({ reason: event.target.value })}
                  />
                </Field>
                {base && !superseded && (
                  <section aria-labelledby="agreement-impact">
                    <h3 id="agreement-impact" className="mb-2 text-xs font-medium">
                      {t(($) => $.studio.impact)}
                    </h3>
                    <div className="rounded-lg border px-3 py-2.5 text-sm">
                      <div className="flex justify-between gap-3">
                        <span>{t(($) => $.studio.agreementNextVersion)}</span>
                        <strong>v{base.version + 1}</strong>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t(($) => $.studio.agreementNextVersionHint)}
                      </p>
                    </div>
                  </section>
                )}
                <Field orientation="horizontal" data-invalid={notice === "approval-required"}>
                  <Checkbox
                    id="agreement-approval"
                    name="accepted"
                    isSelected={draft.accepted}
                    onChange={(accepted) => change({ accepted })}
                    isDisabled={!editable}
                    isRequired
                    isInvalid={notice === "approval-required"}
                    aria-labelledby="agreement-approval-label"
                    aria-describedby="agreement-impact-description"
                  >
                    <span className="sr-only">{t(($) => $.studio.impactAccepted)}</span>
                  </Checkbox>
                  <div>
                    <FieldLabel id="agreement-approval-label" htmlFor="agreement-approval">
                      {t(($) => $.studio.impactAccepted)}
                    </FieldLabel>
                    <FieldDescription id="agreement-impact-description" variant="hint">
                      {t(($) => $.studio.agreementPublishImpact)}
                    </FieldDescription>
                  </div>
                </Field>
              </FieldSet>
              {chain.length > 0 && (
                <section aria-labelledby="agreement-versions">
                  <h3 id="agreement-versions" className="mb-2 text-xs font-medium">
                    {t(($) => $.studio.versions)}
                  </h3>
                  <ul className="divide-y rounded-lg border text-sm">
                    {chain.map((item) => (
                      <li key={item.id} className="flex justify-between gap-3 px-3 py-2.5">
                        <span>
                          <strong>v{item.version}</strong> ·{" "}
                          {t(($) => $.studio.payModels[item.terms.model])},{" "}
                          {agreementFee(item.terms)}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {showDay(item.valid.starts_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </FieldGroup>
      </form>
      <SheetFooter className="flex-wrap">
        <Button variant="outline" isDisabled={preventClose} onPress={close}>
          {t(($) => $.studio.cancel)}
        </Button>
        <PendingButton
          pending={mutating}
          type="submit"
          form="studio-agreement"
          isDisabled={!draft || !editable}
        >
          {t(($) => $.studio.publishVersion)}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
