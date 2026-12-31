import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { DisciplineView, PersonView } from "@ftksaas/api-contracts";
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
  FieldLabel,
  FieldError,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { useCompletion } from "@/lib/completion-notice";
import { PendingButton } from "@/components/completion-notice";
import { CommandRecovery } from "./command-recovery";
import { useMemberCommand } from "./use-member-command";
import {
  prepareStudentDiscipline,
  writeStudentDiscipline,
  studentDisciplineReceipt,
  readStudentDisciplineResult,
  type StudentDisciplineState,
} from "./student-discipline";

export function StudentDisciplineEditor({
  scope,
  person,
  disciplines,
  sourceAvailable,
  onClose,
  onLockChange,
  onAccessLost,
  onRefresh,
}: {
  scope: ClientScope;
  person: PersonView;
  disciplines: DisciplineView[];
  sourceAvailable: boolean;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: (person: PersonView, assertCurrent: () => void) => Promise<void>;
}) {
  const { t } = useTranslation(),
    id = useId(),
    selector = useRef<HTMLSelectElement>(null);
  const active = person.relationships.some(
    (row) => row.center_id === scope.centerId && row.kind === "student" && row.state === "active",
  );
  const [disciplineId, setDiscipline] = useState(""),
    [state, setState] = useState<StudentDisciplineState>(active ? "active" : "inactive"),
    [invalid, setInvalid] = useState(false),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<"source" | "same">();
  const command = useMemberCommand({
    write: writeStudentDiscipline,
    readReceipt: studentDisciplineReceipt,
    readResult: readStudentDisciplineResult,
    onRefresh,
    onAccessLost,
  });
  const locked = preparing || command.locked;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  async function prepare() {
    if (locked || !sourceAvailable || !["ready", "stale", "rejected"].includes(command.state))
      return;
    if (!disciplines.some((row) => row.id === disciplineId)) {
      setInvalid(true);
      selector.current?.focus();
      return;
    }
    command.reset();
    setPreparing(true);
    setError(undefined);
    try {
      void command.start(await prepareStudentDiscipline(scope, person.id, disciplineId, state));
    } catch (failure) {
      if (!onAccessLost(failure))
        setError(
          failure instanceof Error && failure.message === "STUDENT_DISCIPLINE_NO_CHANGE"
            ? "same"
            : "source",
        );
    } finally {
      setPreparing(false);
    }
  }
  const commandState = command.state;
  useCompletion(
    commandState === "saved" ? t(($) => $.studentDiscipline.saved) : undefined,
    onClose,
  );
  const notice =
    commandState === "ready" || commandState === "writing" || commandState === "saved"
      ? undefined
      : t(($) => $.studentDiscipline.states[commandState]);
  const stateLabel = (value: StudentDisciplineState) =>
    value === "active" ? t(($) => $.people.states.active) : t(($) => $.people.states.inactive);
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      showCloseButton={false}
    >
      <SheetHeader>
        <SheetTitle id={id + "-title"}>{t(($) => $.studentDiscipline.title)}</SheetTitle>
        <SheetDescription>{person.display_name}</SheetDescription>
      </SheetHeader>
      <form
        id={id}
        method="post"
        noValidate
        aria-labelledby={id + "-title"}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          void prepare();
        }}
      >
        {notice && (
          <>
            <Alert role="status">
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
            <CommandRecovery command={command} />
          </>
        )}
        <FieldGroup>
          <Field data-invalid={invalid || undefined}>
            <FieldLabel htmlFor={id + "-discipline"}>
              {t(($) => $.studentDiscipline.discipline)}
            </FieldLabel>
            <NativeSelect
              id={id + "-discipline"}
              ref={selector}
              name="discipline"
              autoFocus
              required
              value={disciplineId}
              disabled={locked || !sourceAvailable}
              aria-invalid={invalid}
              aria-describedby={invalid ? id + "-error" : undefined}
              onChange={(event) => {
                setDiscipline(event.target.value);
                setInvalid(false);
                setError(undefined);
              }}
            >
              <NativeSelectOption value="">
                {t(($) => $.studentDiscipline.choose)}
              </NativeSelectOption>
              {disciplines.map((row) => (
                <NativeSelectOption key={row.id} value={row.id}>
                  {row.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {invalid && (
              <FieldError id={id + "-error"}>{t(($) => $.studentDiscipline.required)}</FieldError>
            )}
          </Field>
          <FieldSet>
            <FieldLegend>{t(($) => $.studentDiscipline.state)}</FieldLegend>
            <RadioGroup
              aria-label={t(($) => $.studentDiscipline.state)}
              value={state}
              isDisabled={locked || !sourceAvailable}
              onChange={(value) => {
                if (value === "active" || value === "inactive") {
                  setState(value);
                  setError(undefined);
                }
              }}
            >
              <Field orientation="horizontal">
                <RadioGroupItem
                  id={id + "-active"}
                  aria-labelledby={id + "-active-label"}
                  value="active"
                  isDisabled={!active}
                />
                <FieldLabel id={id + "-active-label"} htmlFor={id + "-active"}>
                  {stateLabel("active")}
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <RadioGroupItem
                  id={id + "-inactive"}
                  aria-labelledby={id + "-inactive-label"}
                  value="inactive"
                />
                <FieldLabel id={id + "-inactive-label"} htmlFor={id + "-inactive"}>
                  {stateLabel("inactive")}
                </FieldLabel>
              </Field>
            </RadioGroup>
          </FieldSet>
        </FieldGroup>
        {error && (
          <Alert role="alert" variant={error === "same" ? "default" : "destructive"}>
            <AlertDescription>
              {error === "same"
                ? t(($) => $.studentDiscipline.same)
                : t(($) => $.studentDiscipline.sourceError)}
            </AlertDescription>
          </Alert>
        )}
      </form>
      <SheetFooter>
        <Button variant="outline" isDisabled={locked} onPress={onClose}>
          {t(($) => $.memberProfile.cancel)}
        </Button>
        <PendingButton
          type="submit"
          form={id}
          pending={preparing || command.busy}
          isDisabled={locked || !sourceAvailable}
        >
          {t(($) => $.studentDiscipline.apply)}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
