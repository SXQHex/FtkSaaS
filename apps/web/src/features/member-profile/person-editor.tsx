import { useContext, useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { PersonView } from "@ftksaas/api-contracts";
import type { ClientScope } from "../../lib/scoped-backend";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { Field, FieldLabel, FieldDescription, FieldGroup } from "@ftksaas/ui/components/field";
import { Skeleton } from "@ftksaas/ui/components/skeleton";
import { Input } from "@ftksaas/ui/components/input";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { PrivateSessionRevision } from "../auth/private-session-revision";
import { ReadRetryButton } from "@/components/read-retry-button";
import { readPerson } from "../people/people";
import { writablePersonField } from "../studio/instructor-identity";
import { useCompletion } from "@/lib/completion-notice";
import { PendingButton } from "@/components/completion-notice";
import { CommandRecovery } from "./command-recovery";
import { useMemberCommand } from "./use-member-command";
import {
  personEditDraft,
  personEditPatch,
  preparePersonEdit,
  writePersonEdit,
  personEditReceipt,
  readPersonEditResult,
  type PersonEditDraft,
} from "./person-edit";

interface Props {
  scope: ClientScope;
  personId: string;
  sourceAvailable: boolean;
  onClose: () => void;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
  onRefresh: (person: PersonView, assertCurrent: () => void) => Promise<void>;
}
export function PersonEditor(props: Props) {
  const { onAccessLost } = props;
  const { t } = useTranslation(),
    id = useId(),
    form = useRef<HTMLFormElement>(null),
    errorFocus = useRef<HTMLDivElement>(null);
  const sessionRevision = useContext(PrivateSessionRevision);
  const query = useQuery({
    queryKey: [
      "person-editor",
      props.scope.accountId,
      props.scope.orgId,
      props.scope.centerId,
      props.personId,
      sessionRevision,
    ],
    queryFn: (readContext) => readPerson(props.scope, props.personId, undefined, readContext),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  useEffect(() => {
    if (query.error) onAccessLost(query.error);
  }, [query.error, onAccessLost]);
  const person =
    props.sourceAvailable && !query.isError && !query.isFetching ? query.data : undefined;
  const [edit, setEdit] = useState<{ revision: number; draft: PersonEditDraft }>(),
    [preparing, setPreparing] = useState(false),
    [error, setError] = useState<"invalid" | "sourceError" | "same">();
  const draft = edit?.revision === sessionRevision ? edit.draft : person && personEditDraft(person);
  const setDraft = (value: PersonEditDraft) => setEdit({ revision: sessionRevision, draft: value });
  const command = useMemberCommand({
    write: writePersonEdit,
    readReceipt: personEditReceipt,
    readResult: readPersonEditResult,
    onRefresh: props.onRefresh,
    onAccessLost,
  });
  const { onLockChange } = props;
  const commandState = command.state;
  useCompletion(commandState === "saved" ? t(($) => $.personEdit.saved) : undefined, props.onClose);
  const locked = preparing || command.locked;
  const disabled = locked || !person;
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    if (error) errorFocus.current?.focus();
  }, [error]);
  async function prepare() {
    if (disabled || !person || !draft || !["ready", "stale", "rejected"].includes(command.state))
      return;
    if (!form.current?.reportValidity()) return;
    try {
      personEditPatch(person, draft);
    } catch {
      setError("invalid");
      return;
    }
    command.reset();
    setPreparing(true);
    setError(undefined);
    try {
      void command.start(await preparePersonEdit(props.scope, person, draft));
    } catch (failure) {
      if (!onAccessLost(failure))
        setError(
          failure instanceof Error && failure.message === "PERSON_EDIT_NO_CHANGE"
            ? "same"
            : "sourceError",
        );
    } finally {
      setPreparing(false);
    }
  }
  const label = (kind: "email" | "phone") =>
    kind === "email" ? t(($) => $.people.email) : t(($) => $.personEdit.phone);
  const notice =
    commandState === "ready" || commandState === "writing" || commandState === "saved"
      ? undefined
      : t(($) => $.personEdit.states[commandState]);
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) props.onClose();
      }}
      showCloseButton={false}
    >
      <SheetHeader>
        <SheetTitle id={id + "-title"}>{t(($) => $.personEdit.title)}</SheetTitle>
        <SheetDescription>{t(($) => $.personEdit.description)}</SheetDescription>
      </SheetHeader>
      {notice && (
        <div className="flex flex-col gap-3 px-6 pt-4">
          <Alert role="status">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
          <CommandRecovery command={command} />
        </div>
      )}
      {person && draft ? (
        <form
          ref={form}
          id={id}
          method="post"
          aria-labelledby={id + "-title"}
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            void prepare();
          }}
        >
          <FieldDescription id={id + "-policy"}>{t(($) => $.personEdit.readonly)}</FieldDescription>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={id + "-name"}>{t(($) => $.people.fullName)}</FieldLabel>
              <Input
                id={id + "-name"}
                name="display_name"
                autoComplete="off"
                required
                autoFocus
                value={draft.name}
                disabled={disabled}
                readOnly={!writablePersonField(person.field_policy?.display_name)}
                aria-describedby={id + "-policy"}
                onChange={(event) => {
                  setDraft({ ...draft, name: event.target.value });
                  setError(undefined);
                }}
              />
            </Field>
            {draft.contacts.map((contact, index) => (
              <Field key={index}>
                <FieldLabel htmlFor={`${id}-contact-${index}`}>
                  {label(contact.kind)} {index + 1}
                </FieldLabel>
                <Input
                  id={`${id}-contact-${index}`}
                  name={`contact-${index}`}
                  type={contact.kind === "email" ? "email" : "tel"}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={contact.value}
                  disabled={disabled}
                  readOnly={
                    index < (person.contacts?.length ?? 0) &&
                    !writablePersonField(person.contacts?.[index]?.field_policy)
                  }
                  aria-describedby={id + "-policy"}
                  onChange={(event) => {
                    setDraft({
                      ...draft,
                      contacts: draft.contacts.map((row, i) =>
                        i === index ? { ...row, value: event.target.value } : row,
                      ),
                    });
                    setError(undefined);
                  }}
                />
              </Field>
            ))}
          </FieldGroup>
          <div className="flex flex-wrap gap-2">
            {(["email", "phone"] as const).map((kind) => (
              <Button
                key={kind}
                type="button"
                variant="outline"
                isDisabled={disabled || !person.contacts}
                onPress={() => {
                  setDraft({ ...draft, contacts: [...draft.contacts, { kind, value: "" }] });
                  setError(undefined);
                }}
              >
                {kind === "email"
                  ? t(($) => $.personEdit.addEmail)
                  : t(($) => $.personEdit.addPhone)}
              </Button>
            ))}
          </div>
          {error && (
            <div ref={errorFocus} tabIndex={-1}>
              <Alert role="alert" variant={error === "same" ? "default" : "destructive"}>
                <AlertDescription>{t(($) => $.personEdit[error])}</AlertDescription>
              </Alert>
            </div>
          )}
        </form>
      ) : (
        <div className="px-6 py-4">
          {query.isError || !props.sourceAvailable ? (
            <p role="alert" className="flex items-center gap-1 text-sm">
              {t(($) => $.memberProfile.readRequired)}
              {query.isError && (
                <ReadRetryButton
                  isDisabled={query.isFetching || command.busy}
                  onPress={() => void query.refetch()}
                />
              )}
            </p>
          ) : (
            <div role="status" aria-label={t(($) => $.people.loading)} className="grid gap-4">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          )}
        </div>
      )}
      <SheetFooter>
        <Button type="button" variant="outline" isDisabled={locked} onPress={props.onClose}>
          {t(($) => $.memberProfile.cancel)}
        </Button>
        <PendingButton
          type="submit"
          form={id}
          pending={preparing || command.busy}
          isDisabled={disabled}
        >
          {t(($) => $.personEdit.apply)}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
