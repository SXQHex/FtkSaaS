import type { ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";
import { PendingButton } from "@/components/completion-notice";
import { XIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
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
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Switch } from "@ftksaas/ui/components/switch";

export function PeopleEntrySheet({
  open,
  onClose,
  name,
  email,
  onName,
  onEmail,
  onSubmit,
  busy = false,
  pending = false,
  personCreated = false,
  invitationNotice,
  onSendInvitation,
  locked = false,
  nameError,
  emailError,
  onNameBlur,
  onEmailBlur,
  formRef,
  recoveryActions,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  email: string;
  onName: (value: string) => void;
  onEmail: (value: string) => void;
  onSubmit?: () => void;
  busy?: boolean;
  pending?: boolean;
  personCreated?: boolean;
  invitationNotice?: string;
  onSendInvitation?: () => void;
  locked?: boolean;
  nameError?: string;
  emailError?: string;
  onNameBlur?: () => void;
  onEmailBlur?: () => void;
  formRef?: RefObject<HTMLFormElement | null>;
  recoveryActions?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Sheet
      showCloseButton={false}
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !busy && !locked) onClose();
      }}
      isDismissable={!busy && !locked}
      isKeyboardDismissDisabled={busy || locked}
    >
      <SheetHeader className="relative pr-14">
        <SheetClose
          variant="ghost"
          size="icon-sm"
          className="absolute top-4 right-4"
          isDisabled={busy || locked}
          aria-label={t(($) => $.studio.close)}
        >
          <XIcon />
        </SheetClose>
        <SheetTitle>{t(($) => $.people.invite)}</SheetTitle>
        <SheetDescription>{t(($) => $.people.entryDescription)}</SheetDescription>
      </SheetHeader>
      <form
        id="people-entry"
        ref={formRef}
        aria-label={t(($) => $.people.invite)}
        aria-busy={busy}
        method="post"
        noValidate
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!personCreated && !busy && !locked) onSubmit?.();
        }}
      >
        <FieldGroup>
          {personCreated && (
            <Alert role="status">
              <AlertDescription>{t(($) => $.people.personCreated)}</AlertDescription>
            </Alert>
          )}
          {invitationNotice && (
            <Alert role="status" id="people-entry-notice" tabIndex={-1}>
              <AlertDescription>{invitationNotice}</AlertDescription>
            </Alert>
          )}
          <Field data-invalid={Boolean(nameError)}>
            <FieldLabel htmlFor="people-name">
              {t(($) => $.people.fullName)} <span aria-hidden="true">*</span>
            </FieldLabel>
            <Input
              id="people-name"
              autoFocus
              onBlur={onNameBlur}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "people-name-error" : undefined}
              name="display_name"
              readOnly={personCreated}
              required
              autoComplete="name"
              value={name}
              onChange={(event) => onName(event.target.value)}
              disabled={busy || locked}
            />
            {nameError && <FieldError id="people-name-error">{nameError}</FieldError>}
          </Field>
          <Field data-invalid={Boolean(emailError)}>
            <FieldLabel htmlFor="people-email">
              {t(($) => $.people.email)} <span aria-hidden="true">*</span>
            </FieldLabel>
            <Input
              id="people-email"
              onBlur={onEmailBlur}
              aria-invalid={Boolean(emailError)}
              name="email"
              readOnly={personCreated}
              required
              type="email"
              autoComplete="email"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(event) => onEmail(event.target.value)}
              disabled={busy || locked}
              aria-describedby={
                emailError ? "people-email-error people-entry-hint" : "people-entry-hint"
              }
            />
            {emailError && <FieldError id="people-email-error">{emailError}</FieldError>}
            <FieldDescription id="people-entry-hint">
              {t(($) => $.people.entryHint)}
            </FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <div className="min-w-0 flex-1">
              <FieldLabel htmlFor="people-activate-later">
                {t(($) => $.people.activateAfterAccept)}
              </FieldLabel>
              <FieldDescription>{t(($) => $.people.activationSeparate)}</FieldDescription>
            </div>
            <Switch
              id="people-activate-later"
              aria-label={t(($) => $.people.activateAfterAccept)}
              isSelected={false}
              isDisabled
            />
          </Field>
        </FieldGroup>
      </form>
      {recoveryActions && <div className="px-5 pb-3">{recoveryActions}</div>}
      <SheetFooter>
        <Button variant="outline" isDisabled={busy || locked} onPress={onClose}>
          {t(($) => $.people.cancel)}
        </Button>
        {personCreated ? (
          <PendingButton
            id="people-send-invitation"
            pending={pending}
            isDisabled={busy || locked || !onSendInvitation}
            onPress={onSendInvitation}
          >
            {t(($) => $.people.sendInvitation)}
          </PendingButton>
        ) : (
          <PendingButton
            pending={pending}
            type="submit"
            form="people-entry"
            isDisabled={busy || locked || !onSubmit}
          >
            {t(($) => $.people.createPerson)}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
