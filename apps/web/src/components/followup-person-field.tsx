import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { LeadsPagination } from "./leads-view";
import { UnreadRow } from "./unread-row";
import { Field, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@ftksaas/ui/components/native-select";

interface FollowupPerson {
  id: string;
  name: string;
}

interface DirectoryGroup<Person extends FollowupPerson> {
  rows: Person[];
  pending: boolean;
  failed: boolean;
  onRetry: () => void;
  onMore?: () => void;
}

export interface FollowupPersonDirectory {
  candidates: DirectoryGroup<
    FollowupPerson & { personId: string; due: string | null; owner: string | null }
  >;
  members?: DirectoryGroup<FollowupPerson>;
}

export function FollowupPersonField({
  directory,
  value,
  disabled,
  onSelect,
}: {
  directory: FollowupPersonDirectory;
  value: string;
  disabled: boolean;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { candidates, members } = directory;
  const groups = [
    {
      ...candidates,
      label: t(($) => $.leads.title),
      unread: t(($) => $.leads.unread),
      prefix: "",
    },
    ...(members
      ? [
          {
            ...members,
            label: t(($) => $.people.title),
            unread: t(($) => $.leads.membersUnread),
            prefix: "member:",
          },
        ]
      : []),
  ];
  const pending = groups.some((group) => group.pending);
  return (
    <FieldGroup className="gap-2">
      <Field className="gap-1" data-disabled={disabled}>
        <FieldLabel htmlFor="lead-new-followup-person" className="font-medium">
          {t(($) => $.leads.followupPerson)}
        </FieldLabel>
        <NativeSelect
          id="lead-new-followup-person"
          className="w-full [&_select]:rounded-lg"
          required
          autoFocus={!disabled}
          value={value}
          disabled={disabled}
          onChange={(event) => onSelect(event.currentTarget.value)}
        >
          {!value && (
            <NativeSelectOption value="" disabled>
              {t(($) => (pending ? $.leads.loading : $.leads.choose))}
            </NativeSelectOption>
          )}
          {groups.map((group) =>
            group.rows.length ? (
              <NativeSelectOptGroup key={group.prefix} label={group.label} disabled={group.pending}>
                {group.rows.map((person) => (
                  <NativeSelectOption key={person.id} value={group.prefix + person.id}>
                    {person.name}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            ) : null,
          )}
        </NativeSelect>
      </Field>
      {groups.every((group) => !group.pending && !group.failed && !group.rows.length) && (
        <p className="text-sm text-muted-foreground">{t(($) => $.leads.noOpenCandidates)}</p>
      )}
      {groups.map((group) =>
        group.failed ? (
          <UnreadRow
            key={group.prefix}
            isDisabled={disabled || group.pending}
            onRetry={group.onRetry}
          >
            {group.unread}
          </UnreadRow>
        ) : group.onMore && group.prefix ? (
          <Button
            key={group.prefix}
            className="self-start"
            variant="outline-subtle"
            size="sm"
            onPress={group.onMore}
            isDisabled={disabled || group.pending}
          >
            {t(($) => $.leads.memberFollowupMore)}
          </Button>
        ) : group.onMore ? (
          <LeadsPagination
            key={group.prefix}
            label={t(($) => $.leads.pagination)}
            busy={disabled || group.pending}
            onNext={group.onMore}
          />
        ) : null,
      )}
    </FieldGroup>
  );
}
