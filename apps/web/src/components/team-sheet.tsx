import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BanIcon, XIcon } from "lucide-react";
import { Text } from "react-aria-components";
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
  FieldDescription,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "./completion-notice";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
type TeamSheetRole = {
  key: string;
  label: string;
  description: string;
  selected: boolean;
  writable: boolean;
};

export function TeamSheet({
  open,
  title,
  description,
  identity,
  recipientPicker,
  invalidField,
  onNameChange,
  onEmailChange,
  roles,
  rolesUnread,
  effects,
  locked = false,
  pending = false,
  dirty = false,
  canCheckResult = false,
  invite = false,
  onRole,
  onReview,
  onClose,
  error,
  submitLabel,
}: {
  open: boolean;
  title: string;
  description: string;
  identity: { name: string; email: string; description?: string };
  recipientPicker?: ReactNode;
  invalidField?: "name" | "email";
  onNameChange?: (value: string) => void;
  onEmailChange?: (value: string) => void;
  roles: TeamSheetRole[];
  rolesUnread: boolean;
  effects: string[];
  locked?: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  dirty?: boolean;
  canCheckResult?: boolean;
  invite?: boolean;
  onRole: (key: string, selected: boolean) => void;
  onReview: () => void;
  onClose: () => void;
  error?: string;
  submitLabel: string;
}) {
  const { t } = useTranslation(),
    id = useId();
  const canSubmit = canCheckResult || (!locked && dirty && !rolesUnread);
  const errorId = `${id}-error`;
  return (
    <Sheet
      className={invite ? "settings-team-sheet settings-team-invite" : "settings-team-sheet"}
      aria-labelledby={`${id}-title`}
      isOpen={open}
      onOpenChange={(value) => {
        if (!value && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
    >
      <SheetHeader>
        <div>
          <SheetTitle id={`${id}-title`}>{title}</SheetTitle>
          <Text slot="description" elementType="div">
            <SheetDescription>{description}</SheetDescription>
          </Text>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.settings.teamEditor.close)}
          isDisabled={locked}
          onPress={onClose}
        >
          <XIcon />
        </Button>
      </SheetHeader>
      <form
        id={`${id}-form`}
        method="post"
        noValidate={invite}
        aria-labelledby={`${id}-title`}
        className="team-sheet-form min-h-0 flex-1 overflow-y-auto px-5 py-4"
        tabIndex={locked ? 0 : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          if (!invite && canSubmit) onReview();
        }}
      >
        <FieldGroup>
          {recipientPicker}
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>{t(($) => $.settings.teamEditor.name)}</FieldLabel>
            <Input
              id={`${id}-name`}
              name="name"
              autoFocus={!!onNameChange}
              autoComplete="off"
              value={identity.name}
              required={invite && !!onNameChange}
              readOnly={!onNameChange}
              onChange={(event) => onNameChange?.(event.target.value)}
              disabled={locked}
              aria-invalid={invalidField === "name" || undefined}
              aria-describedby={invalidField === "name" ? errorId : undefined}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-email`}>{t(($) => $.settings.teamEditor.email)}</FieldLabel>
            <Input
              id={`${id}-email`}
              name="email"
              type="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={identity.email}
              required={invite && !!onEmailChange}
              readOnly={!onEmailChange}
              onChange={(event) => onEmailChange?.(event.target.value)}
              disabled={locked}
              aria-invalid={invalidField === "email" || undefined}
              aria-describedby={
                invalidField === "email"
                  ? errorId
                  : identity.description
                    ? `${id}-identity-hint`
                    : undefined
              }
            />
            {identity.description && (
              <FieldDescription id={`${id}-identity-hint`}>{identity.description}</FieldDescription>
            )}
          </Field>
          {roles.length > 0 && (
            <FieldSet className="gap-2">
              <FieldLegend>{t(($) => $.settings.teamEditor.roles)}</FieldLegend>
              {roles.map((role) => (
                <Checkbox
                  key={role.key}
                  className="team-role-option h-auto w-full justify-start after:hidden"
                  autoFocus={!invite && role.key === "center_manager" && role.writable}
                  name={role.key}
                  isSelected={role.selected}
                  isDisabled={locked || !role.writable}
                  aria-labelledby={`${id}-${role.key}-label`}
                  aria-describedby={`${id}-${role.key}-hint`}
                  onChange={(selected) => onRole(role.key, selected)}
                >
                  <span>
                    <span id={`${id}-${role.key}-label`} className="team-role-label">
                      {role.label}
                    </span>
                    <small id={`${id}-${role.key}-hint`}>{role.description}</small>
                  </span>
                </Checkbox>
              ))}
              {rolesUnread && <p role="status">{t(($) => $.settings.unread)}</p>}
            </FieldSet>
          )}
          <div>
            <p className="team-effect-heading">{t(($) => $.settings.teamEditor.effects)}</p>
            <ul className="team-effects">
              {effects.map((effect) => (
                <li key={effect}>{effect}</li>
              ))}
            </ul>
          </div>
          {error && (
            <p id={errorId} className="team-warning" role="alert">
              <BanIcon aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
        </FieldGroup>
      </form>
      <SheetFooter className="flex-wrap">
        <Button type="button" variant="outline" isDisabled={locked} onPress={onClose}>
          {t(($) => $.settings.discard)}
        </Button>
        <PendingButton
          pending={pending}
          type={invite ? "button" : "submit"}
          form={invite ? undefined : `${id}-form`}
          onPress={invite ? onReview : undefined}
          isDisabled={!canSubmit}
        >
          {submitLabel}
        </PendingButton>
      </SheetFooter>
    </Sheet>
  );
}
