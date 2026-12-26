import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  instructorEmailContact,
  instructorEmailPolicy,
  writablePersonField,
} from "./instructor-identity";
import { useTranslation } from "react-i18next";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { XIcon } from "lucide-react";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import { invalidatePersonIdentityViews } from "../people/people-query";
import {
  instructorEditDraft,
  instructorClassesChanged,
  instructorEditIntent,
  instructorEditSchema,
  loadInstructorEditor,
  saveInstructorEditStep,
  type InstructorEditIntent,
  type InstructorEditState,
  type InstructorEditDraft,
} from "./instructor-edit";
import { InstructorRevoke } from "./instructor-revoke";
import { StudioSheets } from "./studio-sheets";
import type { StudioScope } from "./studio";
import type { StudioViewData } from "./studio-view";
import type { StudioSnapshot } from "./management-snapshot";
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
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect } from "@ftksaas/ui/components/native-select";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Switch } from "@ftksaas/ui/components/switch";
import { Item, ItemGroup, ItemMedia, ItemContent, ItemTitle } from "@ftksaas/ui/components/item";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

type Notice = "ready" | "saved" | "unknown" | "conflict" | "rejected" | "saved-unread";

export function StudioInstructorEditor({
  scope,
  personId,
  previewData,
  classIds,
  onRefresh,
  onObserved,
  onSaved,
  onClose,
  onLockChange,
}: {
  scope: StudioScope;
  personId: string;
  previewData: StudioViewData;
  classIds?: string[];
  onRefresh: () => Promise<StudioSnapshot>;
  onObserved: (state: InstructorEditState) => void;
  onSaved: (personId: string) => void;
  onClose: () => void;
  onLockChange: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const [initial, setInitial] = useState<InstructorEditState>();
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const mounted = useRef(true);
  const { accountId, orgId, centerId } = scope;
  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    // Every opened editor starts with a new exact read, independently of the
    // summary's display cache. A cached prior edit cannot become its write base.
    void loadInstructorEditor({ accountId, orgId, centerId }, personId, controller.signal)
      .then((state) => {
        if (controller.signal.aborted) return;
        setInitial(state);
        onObserved(state);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
      mounted.current = false;
    };
  }, [accountId, orgId, centerId, personId, onObserved]);
  async function retryInitial() {
    if (reading) return;
    setReading(true);
    setFailed(false);
    try {
      const state = await loadInstructorEditor(scope, personId);
      if (mounted.current) {
        setInitial(state);
        onObserved(state);
      }
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      if (mounted.current) setReading(false);
    }
  }
  if (!initial)
    return (
      <StudioSheets
        selection={{ kind: "instructor", id: personId }}
        data={previewData}
        onClose={onClose}
        readOnlyInstructor
        instructorNotice={
          failed ? t(($) => $.studio.resourceReadError) : t(($) => $.studio.loading)
        }
        footerActions={
          failed && (
            <Button
              variant="outline"
              isDisabled={reading}
              onPress={() => {
                void retryInitial();
              }}
            >
              {t(($) => $.studio.retry)}
            </Button>
          )
        }
      />
    );
  return (
    <InstructorEditForm
      initial={initial}
      classIds={classIds}
      onSaved={() => onSaved(personId)}
      scope={scope}
      onClose={onClose}
      onLockChange={onLockChange}
      onRefresh={async () => {
        await onRefresh();
        const result = await loadInstructorEditor(scope, personId);
        if (mounted.current) onObserved(result);
        return result;
      }}
      onRoleRefresh={onRefresh}
    />
  );
}

function InstructorEditForm({
  initial,
  classIds,
  scope,
  onRefresh,
  onRoleRefresh,
  onSaved,
  onClose,
  onLockChange,
}: {
  initial: InstructorEditState;
  classIds?: string[];
  scope: StudioScope;
  onRefresh: () => Promise<InstructorEditState>;
  onRoleRefresh: () => Promise<StudioSnapshot>;
  onSaved: () => void;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const [base, setBase] = useState(initial);
  const [defaultValues, setDefaultValues] = useState(() =>
    instructorEditDraft(initial, undefined, classIds),
  );
  const [notice, setNotice] = useState<Notice>("ready");
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [plan, setPlan] = useState<InstructorEditIntent["steps"]>([]);
  const queue = useRef<{ intent: InstructorEditIntent; next: number } | undefined>(undefined);
  const accepted = useRef(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const formElement = useRef<HTMLFormElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const preventClose = busy || notice === "unknown" || notice === "saved-unread";
  const disabled = busy || notice !== "ready";
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onLockChange(preventClose);
    return () => onLockChange(false);
  }, [preventClose, onLockChange]);
  useBlocker({
    shouldBlockFn: () => lock.current || Boolean(queue.current),
    enableBeforeUnload: preventClose,
    disabled: !preventClose,
  });
  useLayoutEffect(() => {
    if (busy || !previousFocus.current) return;
    const previous = previousFocus.current;
    previousFocus.current = null;
    if (document.activeElement !== document.body) return;
    const target =
      previous.isConnected && !previous.matches(":disabled")
        ? previous
        : formElement.current?.querySelector<HTMLElement>(
            "[data-instructor-recovery]:not(:disabled), #instructor-name:not(:disabled)",
          );
    target?.focus();
  }, [busy, disabled, notice]);
  const form = useForm({
    formId: "studio-instructor-profile",
    defaultValues,
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: instructorEditSchema(base, {
        name: t(($) => $.studio.nameRequired),
        email: t(($) => $.studio.instructorEmailInvalid),
        impact: t(($) => $.studio.instructorImpactRequired),
      }),
    },
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ value }) => {
      if (disabled || lock.current) return;
      previousFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setCompleted(0);
      setPlan([]);
      try {
        const intent = instructorEditIntent(scope, base, value);
        if (!intent.steps.length) {
          resetDraft(instructorEditDraft(base));
          setNotice("ready");
          return;
        }
        queue.current = { intent, next: 0 };
        setPlan(intent.steps);
        setCompleted(0);
        await write();
      } catch {
        setNotice("rejected");
      }
    },
  });

  useCompletion(notice === "saved" ? t(($) => $.studio.completed.instructor) : undefined, onClose);

  function resetDraft(values: InstructorEditDraft) {
    // reset(values) also updates TanStack's defaults. Keep the React options in
    // sync so its next update cannot restore a previously selected contact.
    setDefaultValues(values);
    form.reset(values);
  }

  async function reload() {
    if (lock.current) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lock.current = true;
    setBusy(true);
    try {
      const next = await onRefresh();
      if (!mounted.current) return;
      setBase(next);
      resetDraft(instructorEditDraft(next));
      setPlan([]);
      queue.current = undefined;
      accepted.current = false;
      setCompleted(0);
      setNotice("ready");
    } catch {
      if (mounted.current) setNotice(accepted.current ? "saved-unread" : "rejected");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function reread() {
    const selectedEmail = form.state.values.email;
    const next = await onRefresh();
    if (!mounted.current) return;
    setBase(next);
    resetDraft(instructorEditDraft(next, selectedEmail));
    setPlan([]);
    queue.current = undefined;
    accepted.current = false;
    onSaved();
    setNotice("saved");
  }
  async function retryRead() {
    if (lock.current || !accepted.current) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lock.current = true;
    setBusy(true);
    try {
      await reread();
    } catch {
      if (mounted.current) setNotice("saved-unread");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function write() {
    const current = queue.current;
    if (lock.current || !current || accepted.current) return;
    previousFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    lock.current = true;
    setBusy(true);
    const assertCurrent = capturePrivateReadback(queries);
    try {
      while (current.next < current.intent.steps.length) {
        const step = current.intent.steps[current.next];
        await saveInstructorEditStep(current.intent, current.next);
        current.next++;
        // A later role or class step can fail after the identity write commits.
        assertCurrent();
        if (step?.kind === "profile")
          await invalidatePersonIdentityViews(
            queries,
            current.intent.scope,
            current.intent.personId,
          );
        assertCurrent();
        if (!mounted.current) return;
        setCompleted(current.next);
      }
      accepted.current = true;
      await reread();
    } catch (error) {
      if (!mounted.current) return;
      if (accepted.current) setNotice("saved-unread");
      else if (error instanceof BackendError && error.code === "VERSION_CONFLICT")
        setNotice("conflict");
      else if (
        (error instanceof BackendError && error.code !== "TRANSPORT_ERROR" && !error.retryable) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      )
        setNotice("rejected");
      else setNotice("unknown");
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const active = base.roles.some((item) => item.active);
  const target = base.roles.find((item) => item.active) ?? base.roles[0];
  const canAssign = active && base.assignments !== null;
  const message =
    notice === "unknown"
      ? t(($) => $.studio.resourceUnknown)
      : notice === "conflict"
        ? t(($) => $.studio.instructorConflict)
        : notice === "rejected"
          ? t(($) => $.studio.instructorRejected)
          : notice === "saved-unread"
            ? t(($) => $.studio.instructorSavedUnread)
            : undefined;
  return (
    <Sheet
      isOpen
      showCloseButton={false}
      isDismissable={!preventClose}
      isKeyboardDismissDisabled={preventClose}
      onOpenChange={(value) => {
        if (!value && !preventClose) onClose();
      }}
    >
      <SheetHeader className="relative pr-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em] break-words">
          {base.person.display_name}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {t(($) => $.studio.sheetDescription)}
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
        id="studio-instructor-profile"
        ref={formElement}
        aria-label={t(($) => $.studio.editInstructor)}
        aria-busy={busy}
        noValidate
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup className="gap-4">
          <p className="text-xs text-muted-foreground">{t(($) => $.studio.requiredFields)}</p>
          <form.Field name="name">
            {(field) => (
              <Field
                className="gap-1"
                data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
              >
                <FieldLabel htmlFor="instructor-name">
                  {t(($) => $.studio.fullName)} <span aria-hidden="true">*</span>
                </FieldLabel>
                <Input
                  id="instructor-name"
                  readOnly={!writablePersonField(base.person.field_policy?.display_name)}
                  name="name"
                  autoComplete="name"
                  required
                  disabled={disabled}
                  value={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => {
                    field.handleChange(event.target.value);
                  }}
                  aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                  aria-describedby={
                    field.state.meta.isTouched && !field.state.meta.isValid
                      ? "instructor-name-error instructor-name-source"
                      : "instructor-name-source"
                  }
                />
                <FieldDescription id="instructor-name-source" variant="hint">
                  {t(
                    ($) =>
                      $.studio.personFieldSource[
                        base.person.field_policy?.display_name.source ?? "unknown"
                      ],
                  )}
                </FieldDescription>
                {field.state.meta.isTouched && !field.state.meta.isValid && (
                  <FieldError id="instructor-name-error" errors={field.state.meta.errors} />
                )}
              </Field>
            )}
          </form.Field>
          <form.Field name="emailContactIndex">
            {(field) => (
              <Field className="gap-1">
                <FieldLabel htmlFor="instructor-email-choice">
                  {t(($) => $.studio.chooseContactEmail)}
                </FieldLabel>
                <NativeSelect
                  id="instructor-email-choice"
                  name="emailContactIndex"
                  className="w-full"
                  value={field.state.value === null ? "new" : String(field.state.value)}
                  disabled={disabled || !base.person.contacts}
                  onChange={(event) => {
                    const index = event.target.value === "new" ? null : Number(event.target.value);
                    field.handleChange(index);
                    form.setFieldValue(
                      "email",
                      instructorEmailContact(base.person, index)?.value ?? "",
                    );
                  }}
                >
                  {base.person.contacts?.map(
                    (contact, index) =>
                      contact.kind === "email" && (
                        <option key={index} value={String(index)}>
                          {contact.value}
                        </option>
                      ),
                  )}
                  <option value="new">{t(($) => $.studio.newLocalContactEmail)}</option>
                </NativeSelect>
              </Field>
            )}
          </form.Field>
          <form.Subscribe selector={(state) => state.values.emailContactIndex}>
            {(contactIndex) => (
              <form.Field name="email">
                {(field) => (
                  <Field
                    className="gap-1"
                    data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                  >
                    <FieldLabel htmlFor="instructor-email">{t(($) => $.studio.email)}</FieldLabel>
                    <Input
                      id="instructor-email"
                      name="email"
                      type="email"
                      readOnly={
                        !writablePersonField(instructorEmailPolicy(base.person, contactIndex))
                      }
                      autoComplete="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      disabled={disabled || !base.person.contacts}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(event) => {
                        field.handleChange(event.target.value);
                      }}
                      aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                      aria-describedby={
                        field.state.meta.isTouched && !field.state.meta.isValid
                          ? "instructor-email-error instructor-email-hint"
                          : "instructor-email-hint"
                      }
                    />
                    <FieldDescription id="instructor-email-hint" variant="hint">
                      {t(
                        ($) =>
                          $.studio.personFieldSource[
                            instructorEmailPolicy(base.person, contactIndex)?.source ?? "unknown"
                          ],
                      )}{" "}
                      {base.person.contacts
                        ? t(($) => $.studio.instructorContactHint)
                        : t(($) => $.studio.instructorContactUnavailable)}
                    </FieldDescription>
                    {field.state.meta.isTouched && !field.state.meta.isValid && (
                      <FieldError id="instructor-email-error" errors={field.state.meta.errors} />
                    )}
                  </Field>
                )}
              </form.Field>
            )}
          </form.Subscribe>
          <form.Field name="classIds">
            {(field) => (
              <FieldSet className="gap-3">
                <FieldLegend variant="label">{t(($) => $.studio.teachingDisciplines)}</FieldLegend>
                {base.assignments === null ? (
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.classAssignmentsUnknown)}
                  </FieldDescription>
                ) : (
                  <ItemGroup>
                    {base.classes
                      .filter((item) => item.active)
                      .map((lesson) => (
                        <Item
                          key={lesson.id}
                          role="listitem"
                          variant="outline"
                          size="xs"
                          className="rounded-lg px-3.5 py-2.5"
                        >
                          <ItemMedia>
                            <Checkbox
                              name="classes"
                              value={lesson.id}
                              aria-labelledby={`instructor-class-${lesson.id}`}
                              isSelected={field.state.value.includes(lesson.id)}
                              isDisabled={disabled || !canAssign}
                              onBlur={field.handleBlur}
                              onChange={(selected) => {
                                field.handleChange(
                                  selected
                                    ? [...field.state.value, lesson.id]
                                    : field.state.value.filter((id) => id !== lesson.id),
                                );
                                form.setFieldValue("impactAccepted", false);
                              }}
                            />
                          </ItemMedia>
                          <ItemContent>
                            <FieldLabel id={`instructor-class-${lesson.id}`}>
                              {lesson.name}
                            </FieldLabel>
                          </ItemContent>
                        </Item>
                      ))}
                  </ItemGroup>
                )}
                <FieldDescription variant="hint">
                  {t(($) => $.studio.instructorAssignmentHint)}
                </FieldDescription>
              </FieldSet>
            )}
          </form.Field>
          <form.Subscribe selector={(state) => state.values}>
            {(values) =>
              instructorClassesChanged(base, values) && (
                <form.Field name="impactAccepted">
                  {(field) => (
                    <Field data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}>
                      <div className="flex items-start gap-3">
                        <Checkbox
                          name="impactAccepted"
                          aria-labelledby="instructor-impact-label"
                          isRequired
                          isSelected={field.state.value}
                          onChange={field.handleChange}
                          onBlur={field.handleBlur}
                          isDisabled={disabled}
                          isInvalid={field.state.meta.isTouched && !field.state.meta.isValid}
                          aria-describedby={
                            field.state.meta.isTouched && !field.state.meta.isValid
                              ? "instructor-impact-error"
                              : undefined
                          }
                        />
                        <FieldLabel id="instructor-impact-label">
                          {t(($) => $.studio.instructorAcceptImpact)}
                        </FieldLabel>
                      </div>
                      {field.state.meta.isTouched && !field.state.meta.isValid && (
                        <FieldError id="instructor-impact-error" errors={field.state.meta.errors} />
                      )}
                    </Field>
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>
          <Field orientation="horizontal">
            <div className="flex-1">
              <FieldLabel id="instructor-active-label">{t(($) => $.studio.active)}</FieldLabel>
              <FieldDescription variant="hint">
                {t(($) => $.studio.instructorRoleSeparate)}
              </FieldDescription>
            </div>
            <Switch aria-labelledby="instructor-active-label" isSelected={active} isDisabled />
          </Field>
          {completed > 0 && notice !== "saved" && (
            <p role="status" className="text-sm">
              {t(($) => $.studio.instructorStepsSaved, { count: completed })}
            </p>
          )}
          {plan.length > completed && (
            <ItemGroup>
              {plan.map((step, index) => (
                <Item key={step.key} role="listitem" variant="outline" size="xs">
                  <ItemContent>
                    <ItemTitle>
                      {t(($) => $.studio.instructorStepLabels[step.kind])}
                      {step.kind === "class"
                        ? ` · ${base.classes.find((item) => item.id === step.classId)?.name ?? "—"}`
                        : ""}
                    </ItemTitle>
                    <FieldDescription variant="hint">
                      {index < completed
                        ? t(($) => $.studio.instructorStepRecorded)
                        : index === completed && notice === "unknown"
                          ? t(($) => $.studio.instructorStepUnknown)
                          : index === completed && ["conflict", "rejected"].includes(notice)
                            ? t(($) => $.studio.instructorStepFailed)
                            : t(($) => $.studio.pending)}
                    </FieldDescription>
                  </ItemContent>
                </Item>
              ))}
            </ItemGroup>
          )}
          {message && (
            <Alert role="status" variant={notice === "saved-unread" ? "default" : "destructive"}>
              <AlertDescription className="flex flex-col items-start gap-3">
                {message}
                {notice === "unknown" ? (
                  <Button
                    data-instructor-recovery
                    isDisabled={busy}
                    variant="outline"
                    onPress={() => {
                      void write();
                    }}
                  >
                    {t(($) => $.studio.retrySameRequest)}
                  </Button>
                ) : notice === "saved-unread" ? (
                  <Button
                    data-instructor-recovery
                    isDisabled={busy}
                    variant="outline"
                    onPress={() => {
                      void retryRead();
                    }}
                  >
                    {t(($) => $.studio.retryRead)}
                  </Button>
                ) : (
                  ["conflict", "rejected"].includes(notice) && (
                    <Button
                      data-instructor-recovery
                      isDisabled={busy}
                      variant="outline"
                      onPress={() => {
                        void reload();
                      }}
                    >
                      {t(($) => $.studio.loadLatest)}
                    </Button>
                  )
                )}
              </AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </form>
      <SheetFooter className="flex-wrap">
        <form.Subscribe
          selector={(state) => state.isDirty || instructorClassesChanged(base, state.values)}
        >
          {(dirty) =>
            target && (
              <InstructorRevoke
                scope={scope}
                target={target}
                disabled={disabled || dirty}
                onRefresh={onRoleRefresh}
                onComplete={onClose}
                onLockChange={onLockChange}
              />
            )
          }
        </form.Subscribe>
        <Button variant="outline" isDisabled={preventClose} onPress={onClose}>
          {t(($) => $.studio.cancel)}
        </Button>
        <Button
          variant="outline"
          isDisabled={disabled}
          onPress={() => {
            resetDraft(instructorEditDraft(base));
            setCompleted(0);
            setNotice("ready");
          }}
        >
          {t(($) => $.studio.undo)}
        </Button>
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(submitting) => (
            <PendingButton
              pending={submitting}
              type="submit"
              form="studio-instructor-profile"
              isDisabled={disabled}
            >
              {t(($) => $.studio.save)}
            </PendingButton>
          )}
        </form.Subscribe>
      </SheetFooter>
    </Sheet>
  );
}
