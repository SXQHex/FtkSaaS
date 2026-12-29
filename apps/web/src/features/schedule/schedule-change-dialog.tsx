import type { ReactNode } from "react";
import { useForm } from "@tanstack/react-form";
import { useTranslation } from "react-i18next";
import { Text } from "react-aria-components";
import { z } from "zod";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@ftksaas/ui/components/dialog";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import { ReadRetryButton } from "../../components/read-retry-button";
import { Field, FieldError, FieldLabel } from "@ftksaas/ui/components/field";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { Switch } from "@ftksaas/ui/components/switch";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

interface ScheduleChangeRow {
  id: string;
  title: string;
  room: string | null;
  members?: number;
  /** Set when the member count could not be read. */
  onRetryMembers?: () => void;
  from: string;
  to: string;
  originalMinutes: number;
  minutes: number;
}

type ChangeScope = "single" | "this_and_future";

export function ScheduleChangeDialog({
  rows,
  scope,
  showScope,
  affectedMembers,
  onRetryMembers,
  onRetryScope,
  error,
  locked,
  pending,
  preparing,
  blocked,
  onScope,
  onReason,
  onNotifyMembersChange,
  onClose,
  onSave,
  recoveryActions,
}: {
  rows: ScheduleChangeRow[];
  scope: ChangeScope;
  showScope: boolean;
  affectedMembers?: number;
  /** Set when sessions without a row here could not be counted. */
  onRetryMembers?: () => void;
  /** Set when it could not be read whether later sessions exist. */
  onRetryScope?: () => void;
  error?: string;
  locked: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending: boolean;
  preparing: boolean;
  blocked: boolean;
  onScope: (scope: ChangeScope) => void;
  onReason: (reason: string) => void;
  onNotifyMembersChange: (notifyMembers: boolean) => void;
  onClose: () => void;
  onSave: () => Promise<void>;
  recoveryActions?: ReactNode;
}) {
  const { t } = useTranslation();
  const form = useForm({
    defaultValues: { reason: "", notifyMembers: true },
    validators: {
      onSubmit: z.object({
        notifyMembers: z.boolean(),
        reason: z
          .string()
          .trim()
          .min(
            1,
            t(($) => $.schedule.invalid),
          ),
      }),
    },
    onSubmit: async () => {
      if (!locked && !preparing && !blocked) await onSave();
    },
  });
  return (
    <Dialog
      isOpen
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
      overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
      className="max-h-[calc(100dvh-2rem)] max-w-[min(30rem,calc(100%-2rem))] gap-0 overflow-y-auto rounded-[0.75rem] border border-border bg-card p-0 leading-normal text-card-foreground shadow-[0_1rem_3rem_oklch(0_0_0/25%)] ring-0 sm:max-w-[30rem] dark:ring-0"
    >
      <DialogHeader className="gap-0 px-5 pt-4">
        <DialogTitle className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
          {t(($) => $.schedule.saveTitle)}
        </DialogTitle>
        <Text slot="description" elementType="div" className="mt-0.5">
          <DialogDescription className="leading-normal">
            {t(($) => $.schedule.draftSaveHints[scope])}
          </DialogDescription>
        </Text>
      </DialogHeader>
      <form
        id="schedule-save"
        className="px-5 pt-3.5 pb-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <ul role="list" className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="flex items-start justify-between gap-3 py-3">
              <div>
                <span className="font-medium">{row.title}</span>
                <p className="flex items-center gap-1 text-[0.8125rem] text-muted-foreground">
                  {row.room ?? t(($) => $.schedule.unknown)}
                  {" · "}
                  {row.members === undefined
                    ? "—"
                    : t(($) => $.schedule.draftMemberCount, { members: row.members })}
                  {row.onRetryMembers && <ReadRetryButton onPress={row.onRetryMembers} />}
                </p>
              </div>
              <div className="text-end tabular-nums">
                {row.from}
                <span className="text-muted-foreground"> → </span>
                {row.to}
                {row.minutes !== row.originalMinutes && (
                  <p className="text-muted-foreground">
                    {t(($) => $.schedule.draftDuration, {
                      before: row.originalMinutes,
                      after: row.minutes,
                    })}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
        {onRetryScope && (
          <p className="mt-3 flex items-center gap-1 font-medium">
            {t(($) => $.schedule.changeScope)}
            <ReadRetryButton onPress={onRetryScope} />
          </p>
        )}
        {showScope && (
          <RadioGroup
            className="mt-3 gap-2"
            value={scope}
            isDisabled={locked}
            aria-labelledby="schedule-draft-scope"
            onChange={(value) => {
              if (value === "single" || value === "this_and_future") onScope(value);
            }}
          >
            <p id="schedule-draft-scope" className="font-medium">
              {t(($) => $.schedule.changeScope)}
            </p>
            {(["single", "this_and_future"] as const).map((value) => (
              <RadioGroupItem
                key={value}
                value={value}
                className="aspect-auto h-auto w-full cursor-pointer items-start gap-2.5 rounded-[0.5rem] border-border bg-transparent px-3 py-2.5 text-foreground after:hidden data-selected:border-foreground data-selected:bg-transparent data-selected:text-foreground dark:data-selected:bg-transparent [&_[data-slot=radio-group-indicator]]:relative [&_[data-slot=radio-group-indicator]]:mt-[3px] [&_[data-slot=radio-group-indicator]]:size-[13px] [&_[data-slot=radio-group-indicator]]:shrink-0 [&_[data-slot=radio-group-indicator]]:rounded-full [&_[data-slot=radio-group-indicator]]:border [&_[data-slot=radio-group-indicator]]:border-muted-foreground not-data-selected:[&_[data-slot=radio-group-indicator]]:bg-[light-dark(var(--background),color-mix(in_oklab,var(--foreground)_25%,var(--background)))] [&_[data-slot=radio-group-indicator]>span]:size-[7px] [&_[data-slot=radio-group-indicator]>span]:bg-primary"
              >
                <span>
                  <span className="block font-medium">
                    {t(($) => $.schedule.draftScopes[value])}
                  </span>
                  <small className="block text-xs leading-normal text-muted-foreground">
                    {t(($) => $.schedule.draftScopeHints[value])}
                  </small>
                </span>
              </RadioGroupItem>
            ))}
          </RadioGroup>
        )}
        {error && (
          <Alert role="alert" variant="destructive" className="mt-3">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="mt-3 flex items-center justify-between gap-4">
          <div>
            <p id="schedule-save-notify" className="font-medium">
              {t(($) => $.schedule.notify)}
            </p>
            <p
              id="schedule-save-affected"
              className="text-[0.8125rem] text-muted-foreground tabular-nums"
            >
              {affectedMembers === undefined
                ? "—"
                : t(($) => $.schedule.draftAffected, { members: affectedMembers })}
              {onRetryMembers && <ReadRetryButton onPress={onRetryMembers} />}
            </p>
          </div>
          <form.Field name="notifyMembers">
            {(field) => (
              <Switch
                aria-labelledby="schedule-save-notify"
                aria-describedby="schedule-save-affected"
                isSelected={field.state.value}
                isDisabled={locked}
                onChange={(value) => {
                  field.handleChange(value);
                  onNotifyMembersChange(value);
                }}
                className="mx-[3px] not-data-selected:bg-(--control-outline-border) data-[size=default]:w-9 data-disabled:opacity-100 data-selected:[&_[data-slot=switch-thumb]]:translate-x-4! [&_[data-slot=switch-thumb]]:bg-background!"
              />
            )}
          </form.Field>
        </div>
        <form.Field name="reason">
          {(field) => (
            <Field className="mt-3 gap-1">
              <FieldLabel htmlFor="schedule-save-reason">
                {t(($) => $.schedule.reason)} <span aria-hidden="true">*</span>
              </FieldLabel>
              <Textarea
                id="schedule-save-reason"
                name={field.name}
                aria-invalid={!field.state.meta.isValid}
                aria-describedby={field.state.meta.isValid ? undefined : "schedule-reason-error"}
                required
                rows={2}
                value={field.state.value}
                disabled={locked}
                onBlur={field.handleBlur}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                  onReason(event.target.value);
                }}
                className="max-h-48 min-h-14 resize-y! rounded-md border-input! bg-transparent!"
              />
              <FieldError id="schedule-reason-error" errors={field.state.meta.errors} />
            </Field>
          )}
        </form.Field>
        {recoveryActions}
      </form>
      <DialogFooter className="flex-row flex-wrap items-center justify-between gap-x-3 rounded-b-[0.75rem] border-t border-border bg-muted/50 px-5 py-2.5 sm:justify-between">
        <Button variant="outline-subtle" onPress={onClose} isDisabled={locked}>
          {t(($) => $.people.cancel)}
        </Button>
        <PendingButton
          type="submit"
          form="schedule-save"
          pending={pending}
          autoFocus
          isDisabled={locked || preparing || blocked}
        >
          {t(($) => $.schedule.saveDraft)}
        </PendingButton>
      </DialogFooter>
    </Dialog>
  );
}
