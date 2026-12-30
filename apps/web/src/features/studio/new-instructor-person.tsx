import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { XIcon } from "lucide-react";
import { BackendError } from "../../lib/backend";
import { PendingButton } from "../../components/completion-notice";
import type { PersonSummary } from "@ftksaas/api-contracts";
import type { StudioScope } from "./studio";
import {
  createInstructorPerson,
  findInstructorPeople,
  newInstructorIntent,
  newInstructorSchema,
  type NewInstructorIntent,
} from "./instructor-enrollment";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from "@ftksaas/ui/components/sheet";
import {
  Field,
  FieldGroup,
  FieldSet,
  FieldLegend,
  FieldLabel,
  FieldError,
  FieldDescription,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect } from "@ftksaas/ui/components/native-select";
import { cn } from "@ftksaas/ui/lib/utils";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import type { StudioClass } from "./studio-view";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function NewInstructorPerson({
  scope,
  lessons,
  onSelected,
  onClose,
  onLockChange,
}: {
  scope: StudioScope;
  lessons: StudioClass[];
  onSelected: (personId: string, classIds?: string[]) => void;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState("new");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [resultQuery, setResultQuery] = useState("");
  const [people, setPeople] = useState<PersonSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState("");
  const intent = useRef<NewInstructorIntent | undefined>(undefined);
  const created = useRef<string | undefined>(undefined);
  const lock = useRef(false);
  const mounted = useRef(true);
  const formElement = useRef<HTMLFormElement>(null);
  const preventClose = creating || unknown;
  useLayoutEffect(() => {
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
    shouldBlockFn: () => lock.current || Boolean(intent.current),
    enableBeforeUnload: preventClose,
    disabled: !preventClose,
  });
  const schema = newInstructorSchema({
    name: t(($) => $.studio.nameRequired),
    email: t(($) => $.studio.instructorEmailInvalid),
    classes: t(($) => $.studio.instructorClassRequired),
  });
  const form = useForm({
    formId: "new-instructor-person",
    defaultValues: { name: "", email: "", classIds: [] as string[] },
    validationLogic: revalidateLogic({ mode: "change", modeAfterSubmission: "change" }),
    validators: { onDynamic: schema },
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
      );
    },
    onSubmit: async ({ value }) => {
      if (!preventClose) await create(newInstructorIntent(scope, value));
    },
  });
  function close() {
    if (preventClose || intent.current) return;
    mounted.current = false;
    onClose();
  }
  async function create(next?: NewInstructorIntent) {
    if (lock.current || created.current) return;
    const current = next ?? intent.current;
    if (!current) return;
    intent.current = current;
    setCreating(true);
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const id = await createInstructorPerson(current);
      created.current = id;
      intent.current = undefined;
      if (mounted.current) onSelected(id, current.classIds);
    } catch (error) {
      if (!mounted.current) return;
      if (
        (error instanceof BackendError && error.code !== "TRANSPORT_ERROR" && !error.retryable) ||
        (error instanceof Error && ["AUTH_REQUIRED", "ACCOUNT_CHANGED"].includes(error.message))
      ) {
        intent.current = undefined;
        setUnknown(false);
        setFailed(true);
      } else setUnknown(true);
    } finally {
      lock.current = false;
      if (mounted.current) {
        setBusy(false);
        setCreating(false);
      }
    }
  }
  async function lookup(more = false) {
    if (lock.current || unknown || (more && !cursor)) return;
    const query = more ? resultQuery : search.trim();
    lock.current = true;
    setBusy(true);
    setFailed(false);
    if (!more) {
      setPeople([]);
      setSelected("");
      setCursor(null);
    }
    try {
      const page = await findInstructorPeople(
        scope,
        query,
        more ? (cursor ?? undefined) : undefined,
      );
      if (!mounted.current) return;
      setPeople((current) => (more ? [...current, ...page.items] : page.items));
      setResultQuery(query);
      setCursor(page.next_cursor ?? null);
      setSearched(true);
    } catch {
      if (mounted.current) {
        setPeople([]);
        setSelected("");
        setCursor(null);
        setFailed(true);
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const switchMode = (
    <Button
      variant="link"
      className="h-auto min-h-6 p-0 text-xs text-muted-foreground underline"
      isDisabled={busy || unknown}
      onPress={() => {
        setMode(mode === "new" ? "existing" : "new");
        setFailed(false);
      }}
    >
      {mode === "new" ? t(($) => $.studio.existingPerson) : t(($) => $.studio.newPerson)}
    </Button>
  );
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
          {t(($) => $.studio.addInstructor)}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {t(($) => $.studio.newInstructorDescription)}
        </SheetDescription>
        <SheetClose
          className="absolute top-4 right-4 size-8"
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.studio.close)}
          isDisabled={preventClose}
        >
          <XIcon />
        </SheetClose>
      </SheetHeader>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {mode === "new" ? (
          <form
            id="new-instructor-person"
            ref={formElement}
            aria-label={t(($) => $.studio.newPerson)}
            aria-busy={busy}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <FieldGroup className="gap-4">
              <form.Field name="name">
                {(field) => (
                  <Field
                    className="gap-1"
                    data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel htmlFor="new-instructor-name">
                        {t(($) => $.studio.fullName)}
                      </FieldLabel>
                      {switchMode}
                    </div>
                    <Input
                      id="new-instructor-name"
                      className="border-[color:var(--control-outline-border)]"
                      name="name"
                      autoComplete="name"
                      autoFocus
                      required
                      disabled={preventClose}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.target.value)}
                      onBlur={field.handleBlur}
                      aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                      aria-describedby={
                        field.state.meta.isTouched && !field.state.meta.isValid
                          ? "new-instructor-name-error"
                          : undefined
                      }
                    />
                    {field.state.meta.isTouched && !field.state.meta.isValid && (
                      <FieldError id="new-instructor-name-error" errors={field.state.meta.errors} />
                    )}
                  </Field>
                )}
              </form.Field>
              <form.Field name="email">
                {(field) => (
                  <Field
                    className="gap-1"
                    data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                  >
                    <FieldLabel htmlFor="new-instructor-email">
                      {t(($) => $.studio.email)}
                    </FieldLabel>
                    <Input
                      id="new-instructor-email"
                      className="border-[color:var(--control-outline-border)]"
                      name="email"
                      type="email"
                      placeholder={t(($) => $.studio.instructorEmailPlaceholder)}
                      autoComplete="email"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                      disabled={preventClose}
                      value={field.state.value}
                      onChange={(event) => field.handleChange(event.target.value)}
                      onBlur={field.handleBlur}
                      aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                      aria-describedby={
                        field.state.meta.isTouched && !field.state.meta.isValid
                          ? "new-instructor-email-error"
                          : undefined
                      }
                    />
                    {field.state.meta.isTouched && !field.state.meta.isValid && (
                      <FieldError
                        id="new-instructor-email-error"
                        errors={field.state.meta.errors}
                      />
                    )}
                  </Field>
                )}
              </form.Field>
              <form.Field name="classIds">
                {(field) => {
                  const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
                  return (
                    <FieldSet className="gap-2" data-invalid={invalid}>
                      <FieldLegend variant="label" className="leading-normal">
                        {t(($) => $.studio.teachingDisciplines)}
                      </FieldLegend>
                      {invalid && (
                        <FieldError
                          id="new-instructor-classes-error"
                          errors={field.state.meta.errors}
                        />
                      )}
                      {!lessons.length && (
                        <FieldDescription>
                          {t(($) => $.studio.noInstructorClasses)}
                        </FieldDescription>
                      )}
                      {lessons.map((lesson) => {
                        const selected = field.state.value.includes(lesson.id);
                        return (
                          <Checkbox
                            key={lesson.id}
                            name="classes"
                            value={lesson.id}
                            className={cn(
                              "h-auto w-full cursor-pointer items-start justify-start gap-[0.8125rem] rounded-md border-border bg-transparent px-4 py-2.5 text-sm leading-normal after:hidden",
                              "data-selected:border-foreground data-selected:bg-transparent data-selected:text-foreground",
                              "[&>[data-slot=checkbox-indicator]]:mt-[3px] [&>[data-slot=checkbox-indicator]]:size-[13px] [&>[data-slot=checkbox-indicator]]:rounded-[3px]",
                              "[&>[data-slot=checkbox-indicator]]:border [&>[data-slot=checkbox-indicator]]:border-input",
                              selected
                                ? "[&>[data-slot=checkbox-indicator]]:bg-primary [&>[data-slot=checkbox-indicator]]:text-primary-foreground"
                                : "[&>[data-slot=checkbox-indicator]]:bg-[light-dark(transparent,color-mix(in_srgb,var(--foreground)_20%,var(--background)))]",
                            )}
                            isSelected={selected}
                            isDisabled={preventClose}
                            isInvalid={invalid}
                            aria-describedby={invalid ? "new-instructor-classes-error" : undefined}
                            onBlur={field.handleBlur}
                            onChange={(checked) =>
                              field.handleChange(
                                checked
                                  ? [...field.state.value, lesson.id]
                                  : field.state.value.filter((id) => id !== lesson.id),
                              )
                            }
                          >
                            <span className="min-w-0 break-words">
                              <span className="block font-medium">{lesson.name}</span>
                              {lesson.room && (
                                <span className="block text-xs leading-normal text-muted-foreground">
                                  {lesson.room}
                                </span>
                              )}
                            </span>
                          </Checkbox>
                        );
                      })}
                    </FieldSet>
                  );
                }}
              </form.Field>
            </FieldGroup>
          </form>
        ) : (
          <div className="flex flex-col gap-4">
            <search>
              <form
                aria-label={t(($) => $.studio.findPerson)}
                onSubmit={(event) => {
                  event.preventDefault();
                  void lookup();
                }}
                className="flex flex-wrap items-end gap-3"
              >
                <Field className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <FieldLabel htmlFor="instructor-person-search">
                      {t(($) => $.studio.searchPersonName)}
                    </FieldLabel>
                    {switchMode}
                  </div>
                  <Input
                    id="instructor-person-search"
                    name="query"
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    disabled={busy}
                    autoComplete="off"
                  />
                </Field>
                <Button
                  className="h-auto min-h-8 max-w-full whitespace-normal"
                  type="submit"
                  variant="outline"
                  isDisabled={busy}
                >
                  {t(($) => $.studio.findPerson)}
                </Button>
              </form>
            </search>
            {searched && !failed && (
              <Field className="gap-1">
                <FieldLabel htmlFor="existing-instructor-person">
                  {t(($) => $.studio.existingPerson)}
                </FieldLabel>
                <NativeSelect
                  id="existing-instructor-person"
                  className="w-full"
                  value={selected}
                  onChange={(event) => setSelected(event.target.value)}
                  disabled={busy || !people.length}
                >
                  <option value="">{t(($) => $.studio.choosePerson)}</option>
                  {people.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.display_name}
                    </option>
                  ))}
                </NativeSelect>
                {!people.length && (
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.noPeopleFound)}
                  </FieldDescription>
                )}
              </Field>
            )}
            {cursor && (
              <Button
                className="h-auto min-h-8 max-w-full whitespace-normal"
                variant="outline"
                isDisabled={busy}
                onPress={() => {
                  void lookup(true);
                }}
              >
                {t(($) => $.studio.morePeople)}
              </Button>
            )}
          </div>
        )}
        {(failed || unknown) && (
          <Alert role="status" variant="destructive" className="mt-4">
            <AlertDescription className="flex flex-col items-start gap-3">
              {unknown
                ? t(($) => $.studio.resourceUnknown)
                : mode === "new"
                  ? t(($) => $.studio.personCreateFailed)
                  : t(($) => $.studio.resourceReadError)}
              {unknown && (
                <Button
                  className="h-auto min-h-8 max-w-full whitespace-normal"
                  variant="outline"
                  isDisabled={busy}
                  onPress={() => {
                    void create();
                  }}
                >
                  {t(($) => $.studio.retrySameRequest)}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
      </div>
      <SheetFooter className="flex-wrap">
        <Button
          className="h-auto min-h-8 max-w-full whitespace-normal"
          variant="outline-subtle"
          isDisabled={preventClose}
          onPress={close}
        >
          {t(($) => $.studio.cancel)}
        </Button>
        {mode === "new" ? (
          <form.Subscribe selector={(state) => schema.safeParse(state.values).success}>
            {(valid) => (
              <PendingButton
                pending={creating}
                type="submit"
                form="new-instructor-person"
                isDisabled={preventClose || !valid}
              >
                {t(($) => $.studio.sendInvitation)}
              </PendingButton>
            )}
          </form.Subscribe>
        ) : (
          <Button
            className="h-auto min-h-8 max-w-full whitespace-normal"
            isDisabled={busy || !people.some((person) => person.id === selected)}
            onPress={() => {
              if (!busy && people.some((person) => person.id === selected)) onSelected(selected);
            }}
          >
            {t(($) => $.studio.continueEnrollment)}
          </Button>
        )}
      </SheetFooter>
    </Sheet>
  );
}
