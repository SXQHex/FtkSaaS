import { categoryCount } from "@/lib/booking-categories";
import { useDisplayDateTimeFormat } from "../../lib/display-time-zone";
import { useForm, useStore } from "@tanstack/react-form";
import { memberReservationKeys } from "../member-reservations/member-reservations-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { MemberClass } from "./member-classes-read";
import type { SessionBookingDraft } from "../session-detail/session-detail-panels";
import { readBookingRights } from "../session-detail/session-booking";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import { PendingButton } from "@/components/completion-notice";
import { EventCommandNotice } from "../events/event-command-notice";
import { BackendError } from "../../lib/backend";
import { scheduleBackendError } from "../schedule/schedule-presentation";
import {
  memberClassIntent,
  writeMemberClass,
  readMemberClassReceipt,
  readMemberClassResult,
  type ClassAction,
} from "./member-class-command";
import { MemberClassSheet } from "./member-class-sheet";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { RadioGroup } from "@ftksaas/ui/components/radio-group";
import { MemberRightOption } from "@/components/member-right-option";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { MemberCancellationPolicy } from "./member-cancellation-policy";
import { MemberDocumentsPanel } from "../member-documents/member-documents-panel";
export function MemberClassEditor({
  scope,
  personId,
  before,
  action,
  timezone,
  onSaved,
  onClose,
  onReload,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  personId: string;
  before: MemberClass;
  action: ClassAction;
  timezone: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
  onReload: () => void;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (cause: unknown) => boolean;
}) {
  const displayDateTime = useDisplayDateTimeFormat();
  const { t } = useTranslation();
  const [initial] = useState<SessionBookingDraft>(() => ({
    query: "",
    personId,
    saleId: "",
    mode: action === "accept" ? "flexible" : "priority",
    category: "",
    override: false,
    reason: "",
    reviewed: false,
  }));
  const form = useForm({ defaultValues: initial, onSubmit: ({ value }) => submit(value) });
  const draft = useStore(form.store, (state) => state.values);
  const [preparing, setPreparing] = useState(false),
    [documentsLocked, setDocumentsLocked] = useState(false),
    [chosenAction, setChosenAction] = useState<ClassAction>(),
    [error, setError] = useState<string>();
  const executing = useRef(false),
    mounted = useRef(true),
    alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const command = useMemberCommand({
    write: async (intent: Parameters<typeof writeMemberClass>[0]) => {
      try {
        return await writeMemberClass(intent);
      } catch (cause) {
        if (
          mounted.current &&
          cause instanceof BackendError &&
          !cause.retryable &&
          [
            "DOCUMENT_REQUIRED",
            "DEBT_BOOKING_BLOCKED",
            "ENTITLEMENT_UNAVAILABLE",
            "INSUFFICIENT_STUDENT_CREDIT",
            "CREDIT_LIMIT_EXCEEDED",
            "QUOTA_EXCEEDED",
          ].includes(cause.code)
        )
          setError(scheduleBackendError(cause.code, t));
        throw cause;
      }
    },
    readReceipt: readMemberClassReceipt,
    readResult: readMemberClassResult,
    onRefresh: onSaved,
    onAccessLost,
  });
  useCompletion(
    command.state === "saved" && chosenAction
      ? t(($) => $.memberClasses.completed[chosenAction])
      : undefined,
    onClose,
  );
  const working = preparing || command.busy;
  const documentLock = useCallback((value: boolean) => setDocumentsLocked(value), []);
  const acceptedDocument = useCallback(() => form.setFieldValue("reviewed", false), [form]);
  const locked = preparing || command.locked || documentsLocked,
    readOnly = locked || command.state !== "ready";
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  const rights = useQuery({
    queryKey: memberReservationKeys.bookingRights(scope, personId, before.id, draft.mode),
    queryFn: (readContext) =>
      readBookingRights(scope, personId, before.id, draft.mode, readContext),
    enabled: action === "book" || action === "accept",
    retry: false,
  });
  useEffect(() => {
    if (rights.error) onAccessLost(rights.error);
  }, [rights.error, onAccessLost]);
  const joining =
    action === "join" ||
    (action === "book" &&
      !!draft.category &&
      categoryCount(before.capacity.category_remaining, draft.category) === 0);
  const targetAction = joining ? "join" : action;
  const label =
    targetAction === "book"
      ? t(($) => $.memberClasses.confirm)
      : t(($) => $.memberClasses[targetAction]);
  const categoryNeeded = Boolean(before.capacity.categories);
  const unavailable = joining && !before.member_lesson.waitlist_enabled;
  async function submit(draft: SessionBookingDraft, chosen: ClassAction = targetAction) {
    if (executing.current || readOnly || unavailable) return;
    if (
      !draft.reviewed ||
      (categoryNeeded && !draft.category && (chosen === "book" || chosen === "join")) ||
      (chosen === "book" && !draft.saleId)
    ) {
      setError(t(($) => $.memberClasses.invalid));
      return;
    }
    executing.current = true;
    setChosenAction(chosen);
    setPreparing(true);
    setError(undefined);
    try {
      const intent = await memberClassIntent(scope, personId, before, chosen, draft);
      if (mounted.current) await command.start(intent);
    } catch (cause) {
      if (mounted.current && !onAccessLost(cause))
        setError(
          cause instanceof BackendError
            ? scheduleBackendError(cause.code, t)
            : t(($) => $.memberClasses.invalid),
        );
    } finally {
      executing.current = false;
      if (mounted.current) setPreparing(false);
    }
  }
  const date = displayDateTime("tr-TR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: timezone,
  });
  const sources = rights.isError
    ? []
    : (rights.data?.filter((row) => row.state === "active" && row.booking_mode === draft.mode) ??
      []);
  return (
    <MemberClassSheet
      open
      title={
        action === "book"
          ? t(($) => $.memberClasses.book)
          : action === "accept"
            ? t(($) => $.memberClasses.offer)
            : t(($) => $.memberClasses[action])
      }
      description={`${before.title} · ${date.format(new Date(before.starts_at))}`}
      locked={locked}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      action={{
        label,
        pending: working && chosenAction !== "reject",
        disabled:
          readOnly ||
          unavailable ||
          (!joining && action === "book" && (rights.isFetching || rights.isError)),
        onPress: () => {
          void form.handleSubmit();
        },
      }}
    >
      <EventCommandNotice command={command} onReload={onReload} />
      <FieldGroup>
        {(action === "book" || action === "accept") && (
          <>
            {action === "book" && (
              <Field>
                <FieldLabel htmlFor="member-class-mode">
                  {t(($) => $.memberClasses.chooseMode)}
                </FieldLabel>
                <NativeSelect
                  id="member-class-mode"
                  value={draft.mode}
                  disabled={readOnly}
                  onChange={(e) => {
                    const mode = e.target.value;
                    if (mode === "priority" || mode === "flexible") {
                      form.setFieldValue("mode", mode);
                      form.setFieldValue("saleId", "");
                      form.setFieldValue("reviewed", false);
                    }
                  }}
                >
                  <NativeSelectOption value="priority">
                    {t(($) => $.memberClasses.modes.priority)}
                  </NativeSelectOption>
                  <NativeSelectOption value="flexible">
                    {t(($) => $.memberClasses.modes.flexible)}
                  </NativeSelectOption>
                </NativeSelect>
              </Field>
            )}
            {!joining && (
              <Field>
                <FieldLabel id="member-class-rights">
                  {action === "accept"
                    ? t(($) => $.memberDocuments.chooseContext)
                    : t(($) => $.memberClasses.chooseRight)}
                </FieldLabel>
                {action === "accept" && (
                  <FieldDescription>{t(($) => $.memberDocuments.offerContext)}</FieldDescription>
                )}
                <RadioGroup
                  aria-labelledby="member-class-rights"
                  value={draft.saleId}
                  isDisabled={readOnly || rights.isFetching}
                  onChange={(saleId) => {
                    form.setFieldValue("saleId", saleId);
                    form.setFieldValue("reviewed", false);
                  }}
                >
                  {sources.map((row) => (
                    <MemberRightOption key={row.sale_id} value={row.sale_id}>
                      {t(($) => $.memberClasses.rightLabel, {
                        start: row.start_date,
                        end: row.end_date,
                        amount:
                          row.kind === "timed"
                            ? t(($) => $.memberClasses.timed)
                            : t(($) => $.memberClasses.credits, {
                                count: row.available_at_session ?? row.available,
                              }),
                      })}
                    </MemberRightOption>
                  ))}
                </RadioGroup>
                {!rights.isFetching && !sources.length && (
                  <FieldDescription>{t(($) => $.memberClasses.noRights)}</FieldDescription>
                )}
              </Field>
            )}
            {rights.isError && (
              <Button
                variant="outline"
                isDisabled={readOnly}
                onPress={() => {
                  void rights.refetch();
                }}
              >
                {t(($) => $.memberClasses.readRights)}
              </Button>
            )}
          </>
        )}
        {(action === "book" || action === "join") && categoryNeeded && (
          <Field>
            <FieldLabel htmlFor="member-class-category">
              {t(($) => $.memberClasses.category)}
            </FieldLabel>
            <NativeSelect
              id="member-class-category"
              value={draft.category}
              disabled={readOnly}
              onChange={(e) => {
                const category = e.target.value;
                if (category === "" || category === "male" || category === "female") {
                  form.setFieldValue("category", category);
                  form.setFieldValue("reviewed", false);
                }
              }}
            >
              <NativeSelectOption value="">{t(($) => $.memberClasses.choose)}</NativeSelectOption>
              {(["male", "female"] as const).map((category) => (
                <NativeSelectOption key={category} value={category}>
                  {t(($) => $.memberClasses.categories[category])}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
        {((action === "book" && !joining && draft.saleId) || action === "accept") && (
          <MemberDocumentsPanel
            key={`${draft.mode}:${draft.saleId}`}
            binding={{
              scope,
              personId,
              context: {
                gate: "reservation",
                subject: { type: "sessions", id: before.id },
                ...(sources.find((row) => row.sale_id === draft.saleId)?.product_version_id
                  ? {
                      product_version_id: sources.find((row) => row.sale_id === draft.saleId)!
                        .product_version_id,
                    }
                  : {}),
              },
            }}
            disabled={preparing || command.state !== "ready"}
            onLockChange={documentLock}
            onAccepted={acceptedDocument}
            onAccessLost={onAccessLost}
          />
        )}
        <MemberCancellationPolicy
          value={
            before.member_lesson.own_reservation?.cancellation ?? before.member_lesson.cancellation
          }
          timezone={timezone}
        />
        {joining && <p>{t(($) => $.memberClasses.waitlistHint)}</p>}
        {unavailable && <p>{t(($) => $.memberClasses.waitlistOff)}</p>}
        {action === "accept" && before.member_lesson.own_waitlist?.offer && (
          <p>
            {t(($) => $.memberClasses.offerExpires, {
              time: date.format(new Date(before.member_lesson.own_waitlist.offer.expires_at)),
            })}
          </p>
        )}
        <FieldDescription>{t(($) => $.memberClasses.noOverride)}</FieldDescription>
        <Field orientation="horizontal">
          <Checkbox
            id="member-class-review"
            isSelected={draft.reviewed}
            isDisabled={readOnly}
            onChange={(reviewed) => form.setFieldValue("reviewed", reviewed)}
          />
          <FieldLabel htmlFor="member-class-review">{t(($) => $.memberClasses.review)}</FieldLabel>
        </Field>
      </FieldGroup>
      {action === "accept" && (
        <PendingButton
          variant="outline"
          pending={working && chosenAction === "reject"}
          isDisabled={readOnly}
          onPress={() => {
            void submit(form.state.values, "reject");
          }}
        >
          {t(($) => $.memberClasses.reject)}
        </PendingButton>
      )}
      {error && (
        <Alert ref={alert} tabIndex={-1} variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </MemberClassSheet>
  );
}
