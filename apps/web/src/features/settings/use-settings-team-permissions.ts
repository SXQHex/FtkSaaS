import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useForm, useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { capturePrivateReadback } from "../../lib/cache-invalidation";
import type { ClientScope } from "../../lib/scoped-backend";
import { useMemberCommand } from "../member-profile/use-member-command";
import { useCompletion } from "@/lib/completion-notice";
import {
  readTeamPermissionDirectory,
  linkedPermissions,
  teamPermissionIntent,
  teamPermissions,
  writeTeam,
  type TeamPermission,
} from "./settings-team";

const permissionChange = z.object({
  personId: z.uuid(),
  permission: z.enum(teamPermissions),
  enabled: z.boolean(),
  version: z.number().int().positive(),
});
type Change = z.input<typeof permissionChange>;
const permissionForm = z.object({ draft: z.map(z.string(), permissionChange) });
type SaveProgress = {
  changes: Change[];
  completed: number;
  versions: Map<string, number>;
  pending?: ReturnType<typeof teamPermissionIntent>;
  result?: Awaited<ReturnType<typeof writeTeam>>;
};

export const teamPermissionsKey = (scope: ClientScope) =>
  ["settings-team-permissions", scope] as const;

export function useSettingsTeamPermissions({
  scope,
  ownerPersonId,
  enabled,
  locked,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  ownerPersonId?: string;
  enabled: boolean;
  locked: boolean;
  onLockChange: (value: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const form = useForm({
    defaultValues: { draft: new Map<string, Change>() },
    validators: { onSubmit: permissionForm },
    onSubmit: () => {
      if (!canSave) return;
      if (command.state === "saved-unread") void command.readReceipt();
      else if (recovery) void command.retry();
      else void command.start(changes);
    },
  });
  const draft = useStore(form.store, (state) => state.values.draft);
  const [matchesReadback, setMatchesReadback] = useState(true);
  const progress = useRef<SaveProgress | undefined>(undefined);
  const matrix = useQuery({
    queryKey: teamPermissionsKey(scope),
    enabled,
    queryFn: (context) => readTeamPermissionDirectory(scope, context),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (enabled && matrix.error) onAccessLost(matrix.error);
  }, [enabled, matrix.error, onAccessLost]);

  const command = useMemberCommand({
    write: async (changes: Change[]) => {
      if (progress.current?.changes !== changes)
        progress.current = { changes, completed: 0, versions: new Map() };
      const save = progress.current;
      const assertCurrent = capturePrivateReadback(queries);
      for (const change of changes.slice(save.completed)) {
        assertCurrent();
        // Keep the exact request for the unresolved cell until it is acknowledged.
        save.pending ??= teamPermissionIntent(
          scope,
          change.personId,
          change.permission,
          change.enabled,
          save.versions.get(change.personId) ?? change.version,
        );
        const result = await writeTeam(save.pending);
        assertCurrent();
        const version = result.version;
        if (
          version === undefined ||
          !Number.isSafeInteger(version) ||
          version <= save.pending.request.expected_version
        )
          throw Error("TEAM_PERMISSION_VERSION_INVALID");
        save.versions.set(change.personId, version);
        save.result = result;
        save.pending = undefined;
        save.completed++;
      }
      if (!save.result) throw Error("TEAM_PERMISSION_SAVE_EMPTY");
      return save.result;
    },
    readResult: async (changes) => {
      const { data } = await matrix.refetch({ throwOnError: true });
      if (!data) throw Error("TEAM_PERMISSION_UNAVAILABLE");
      const people = new Map(data.map((person) => [person.id, person]));
      let matches = true;
      for (const { personId, permission, enabled } of changes) {
        const person = people.get(personId);
        const version = progress.current?.versions.get(personId);
        if (!person || version === undefined || person.version < version)
          throw Error("TEAM_PERMISSION_READBACK_STALE");
        if (person.cells[permission]?.enabled !== enabled) matches = false;
      }
      return matches;
    },
    onRefresh: async (matches) => {
      form.reset();
      setMatchesReadback(matches);
    },
    onAccessLost,
  });

  useEffect(() => {
    if (!command.locked) return;
    onLockChange(true);
    return () => onLockChange(false);
  }, [command.locked, onLockChange]);

  useCompletion(
    command.state === "saved" && matchesReadback
      ? t(($) => $.settings.completed.permissions)
      : undefined,
  );
  const rejected = command.state === "stale" || command.state === "rejected";
  const refreshAfterRejection = useEffectEvent(() => {
    if (enabled && !command.unavailable) void matrix.refetch();
  });
  useEffect(() => {
    if (rejected) refreshAfterRejection();
  }, [rejected]);

  const people =
    enabled && !command.unavailable && !matrix.isError
      ? (matrix.data ?? []).map((person) => {
          const owner = person.id === ownerPersonId;
          return {
            ...person,
            owner,
            // Only a manager can hold the discount; every other grant belongs to staff.
            adjustable: (permission: TeamPermission) =>
              Boolean(person.cells[permission]?.writable) &&
              (permission === "sale.discount"
                ? person.manager
                : person.staff && !person.manager && !owner),
          };
        })
      : [];
  const peopleById = new Map(people.map((person) => [person.id, person]));
  const changes = [...draft.values()].filter(({ personId, permission }) => {
    return peopleById.get(personId)?.adjustable(permission);
  });
  const editable = enabled && matrix.isSuccess && !matrix.isFetching && !locked && !command.locked;
  const recovery = command.locked && !command.busy;
  const hasDraft = !rejected && changes.length > 0;
  const canSave = enabled && (recovery || (editable && hasDraft));
  const canDiscard = !locked && !command.locked && hasDraft;
  const cellKey = (personId: string, permission: TeamPermission) => `${personId}:${permission}`;
  const status = t(($) => {
    if (command.busy) return $.events.commandStates.writing;
    if (command.state === "unknown" || command.state === "pending")
      return $.settings.teamNative.permissionsRetry;
    if (command.state === "saved-unread") return $.settings.teamNative.permissionsReread;
    if (matrix.isFetching) return $.settings.unread;
    if (matrix.isError || !enabled) return $.settings.teamNative.permissionsIncomplete;
    if (rejected) return $.settings.teamNative.permissionsRejected;
    if (command.state === "saved" && !matchesReadback)
      return $.settings.teamNative.permissionsChanged;
    return hasDraft
      ? $.settings.teamNative.permissionDraft
      : $.settings.teamNative.permissionsSaved;
  });
  return {
    people,
    pending: matrix.isFetching,
    editable,
    status,
    canSave,
    canDiscard,
    selected: (personId: string, permission: TeamPermission, current: boolean) => {
      if (rejected) return current;
      const own = draft.get(cellKey(personId, permission));
      if (own) return own.enabled;
      const linked = (enabled: boolean) =>
        linkedPermissions(permission, !enabled).some(
          (other) => draft.get(cellKey(personId, other))?.enabled === enabled,
        );
      // A drafted write shows its reads as open; a drafted closed read shows its writes as closed.
      return linked(true) || (!linked(false) && current);
    },
    change: (personId: string, permission: TeamPermission, enabled: boolean) => {
      const person = peopleById.get(personId);
      const cell = person?.cells[permission];
      if (!editable || !cell || !person?.adjustable(permission)) return;
      command.reset();
      form.setFieldValue("draft", (previous) => {
        const key = cellKey(personId, permission);
        const next = new Map(rejected ? undefined : previous);
        for (const linked of linkedPermissions(permission, enabled))
          next.delete(cellKey(personId, linked));
        if (enabled === (cell.enabled ?? cell.effective)) next.delete(key);
        else
          next.set(key, {
            personId,
            permission,
            enabled,
            version: next.get(key)?.version ?? person.version,
          });
        return next;
      });
    },
    discard: () => {
      if (!canDiscard) return;
      command.reset();
      form.reset();
    },
    save: () => {
      void form.handleSubmit();
    },
  };
}
