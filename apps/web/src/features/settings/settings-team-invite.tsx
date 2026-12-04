import { useEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { useForm, useStore } from "@tanstack/react-form";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import type { JobRef, PersonSummary, PersonView } from "@ftksaas/api-contracts";
import { Button } from "@ftksaas/ui/components/button";
import { BackendError } from "../../lib/backend";
import type { ClientScope } from "../../lib/scoped-backend";
import {
  createPerson,
  personCreateIntent,
  personEntrySchema,
  readPerson,
  readPersonInvitationJob,
  sendPersonInvitation,
  type PersonCreateIntent,
} from "../people/people";
import { TeamSheet } from "../../components/team-sheet";
import { TeamInvitePersonPicker } from "../../components/team-invite-person-picker";
import { readTeamPerson, teamRoleAssignment, writeTeam, type ManagerRole } from "./settings-team";

const inviteRoles = ["center_manager", "staff"] as const;
type InviteRole = (typeof inviteRoles)[number];
type InviteFailure =
  | "rejected"
  | "alreadyLinked"
  | "recipientChanged"
  | "inviteUnread"
  | "roleUnread"
  | "rolesRejected"
  | "jobUnread";
type InviteTarget =
  | { kind: "new"; create: PersonCreateIntent }
  | { kind: "existing"; id: string; email: string; directory?: ManagerRole };

function singleInvitationEmail(person: PersonView | undefined) {
  const addresses = person?.contacts?.filter((contact) => contact.kind === "email");
  return addresses?.length === 1 ? addresses[0]?.value : undefined;
}

export function SettingsTeamInvite({
  scope,
  existingEmails,
  canReadOrganization,
  canManageManagers,
  onQueued,
  onClose,
  onLockChange,
  onAccessLost,
}: {
  scope: ClientScope;
  existingEmails: string[];
  canReadOrganization: boolean;
  canManageManagers: boolean;
  onQueued: (state: JobRef["state"]) => void;
  onClose: () => void;
  onLockChange: (locked: boolean) => void;
  onAccessLost: (error: unknown) => boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<InviteFailure>();
  const [created, setCreated] = useState(false);
  const [selected, setSelected] = useState<PersonSummary>();
  const [searchOpen, setSearchOpen] = useState(false);
  const directory = canReadOrganization ? "org_manager" : undefined;
  const details = useQuery({
    queryKey: ["team-invite-person", scope, directory, selected?.id],
    queryFn: selected
      ? ({ signal }) => readTeamPerson(scope, selected.id, directory, signal)
      : skipToken,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const selectedDetails =
    !details.isError && details.data?.id === selected?.id ? details.data : undefined;
  const selectedEmail = singleInvitationEmail(selectedDetails);
  const attempt = useRef<{
    scope: ClientScope;
    target: InviteTarget;
    inviteKey: string;
    createdId?: string;
    roles: readonly InviteRole[];
    remaining?: ReturnType<typeof teamRoleAssignment>[];
    job?: JobRef;
  }>(undefined);
  const running = useRef(false);
  const mounted = useRef(true);
  const uncertain =
    failure === "inviteUnread" || failure === "roleUnread" || failure === "jobUnread";
  const locked = busy || uncertain;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!locked) return;
    onLockChange(true);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useBlocker({
    shouldBlockFn: () => running.current || uncertain,
    enableBeforeUnload: locked,
    disabled: !locked,
  });
  const personSchema = personEntrySchema({
    name: t(($) => $.settings.teamEditor.requiredName),
    email: t(($) => $.settings.teamEditor.invalidEmail),
  });
  const identitySchema = personSchema.extend({
    email: z.string().trim().pipe(personSchema.shape.email),
    center_manager: z.boolean(),
    staff: z.boolean(),
  });
  const form = useForm({
    defaultValues: { name: "", email: "", center_manager: false, staff: false },
    validators: {
      onSubmit: ({ value }) =>
        selected ? undefined : identitySchema.safeParse(value).error?.issues[0]?.message,
    },
    onSubmit: async () => {
      await send();
    },
  });
  const values = useStore(form.store, (state) => state.values);
  const validation = identitySchema.safeParse(values);
  const duplicate =
    !selected &&
    validation.success &&
    existingEmails.some((value) => value.toLowerCase() === validation.data.email.toLowerCase());
  const selectedRoles = inviteRoles.filter((role) => values[role]);
  const canSend =
    (selected ? Boolean(selectedEmail && !details.isFetching) : validation.success) &&
    !duplicate &&
    failure !== "rolesRejected" &&
    failure !== "alreadyLinked" &&
    failure !== "recipientChanged" &&
    (!values.center_manager || canManageManagers);
  const effects: string[] = [t(($) => $.settings.teamEditor.inviteEffect)];
  if (selectedRoles.length) {
    const labels = selectedRoles.map((role) => t(($) => $.settings.teamNative.roles[role]));
    effects.push(t(($) => $.settings.teamNative.effectAdd, { role: labels.join(", ") }));
    effects.push(
      values.center_manager
        ? t(($) => $.settings.teamNative.centerManagerEffect)
        : t(($) => $.settings.teamEditor.staffInviteEffect),
    );
  }
  async function send() {
    if (running.current || (!canSend && !uncertain)) return;
    let current = attempt.current;
    if (!current) {
      let target: InviteTarget;
      if (selected && selectedEmail) {
        target = { kind: "existing", id: selected.id, email: selectedEmail, directory };
      } else if (!selected && validation.success) {
        target = { kind: "new", create: personCreateIntent(scope, validation.data) };
      } else return;
      current = { scope: { ...scope }, target, inviteKey: uuidv7(), roles: selectedRoles };
      attempt.current = current;
    }
    running.current = true;
    setBusy(true);
    let stage: "invite" | "roles" | "job" = "invite";
    try {
      if (!current.job) {
        const target = current.target;
        const personId =
          target.kind === "existing"
            ? target.id
            : (current.createdId ??= await createPerson(target.create));
        if (!mounted.current) return;
        if (target.kind === "new") setCreated(true);
        const person =
          target.kind === "existing"
            ? await readTeamPerson(current.scope, personId, target.directory)
            : await readPerson(current.scope, personId);
        const expectedEmail = target.kind === "existing" ? target.email : target.create.email;
        if (
          person.id !== personId ||
          singleInvitationEmail(person)?.toLowerCase() !== expectedEmail.toLowerCase()
        )
          throw Error("INVITATION_RECIPIENT_CHANGED");
        if (!mounted.current) return;
        current.remaining ??= current.roles.map((role) =>
          teamRoleAssignment(current.scope, person.id, role),
        );
        current.job = await sendPersonInvitation({
          scope: current.scope,
          personId: person.id,
          key: current.inviteKey,
        });
      }
      if (!mounted.current) return;
      stage = "roles";
      for (const assignment of current.remaining ?? []) {
        const receipt = await writeTeam(assignment);
        if (!receipt.primary_id) throw Error("TEAM_RESULT_UNAVAILABLE");
        if (!mounted.current) return;
        current.remaining = current.remaining?.slice(1);
      }
      stage = "job";
      const job = await readPersonInvitationJob(current.scope, current.job);
      if (job.id !== current.job.job_id) throw Error("INVITATION_READ_UNAVAILABLE");
      if (mounted.current) onQueued(job.state);
    } catch (error) {
      if (!mounted.current) return;
      const accessLost = onAccessLost(error);
      const definite =
        accessLost ||
        (error instanceof BackendError &&
          !error.retryable &&
          ![
            "TRANSPORT_ERROR",
            "OPERATION_IN_PROGRESS",
            "OPERATION_RESULT_EXPIRED",
            "IDEMPOTENCY_PAYLOAD_MISMATCH",
          ].includes(error.code)) ||
        (error instanceof Error && error.message === "INVITATION_RECIPIENT_CHANGED");
      if (stage === "roles") setFailure(definite ? "rolesRejected" : "roleUnread");
      else if (stage === "job") setFailure(accessLost ? "rejected" : "jobUnread");
      else {
        if (error instanceof BackendError && error.code === "ACCOUNT_ALREADY_LINKED") {
          setFailure("alreadyLinked");
        } else if (error instanceof Error && error.message === "INVITATION_RECIPIENT_CHANGED") {
          setFailure("recipientChanged");
        } else setFailure(definite ? "rejected" : "inviteUnread");
        if (definite && !current.createdId) attempt.current = undefined;
        if (definite && current.createdId) current.inviteKey = uuidv7();
      }
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const validationIssue = values.name || values.email ? validation.error?.issues[0] : undefined;
  const error = failure
    ? {
        rejected: t(($) => $.people.writeRejected),
        alreadyLinked: t(($) => $.settings.teamNative.inviteAlreadyLinked),
        recipientChanged: t(($) => $.settings.teamNative.inviteRecipientChanged),
        inviteUnread: t(($) => $.settings.teamEditor.inviteUnread),
        roleUnread: t(($) => $.settings.teamEditor.inviteRoleUnread),
        rolesRejected: t(($) => $.settings.teamEditor.inviteRolesRejected),
        jobUnread: t(($) => $.people.jobUnread),
      }[failure]
    : selected
      ? details.isError
        ? t(($) => $.settings.teamNative.searchFailed)
        : details.isSuccess && !selectedEmail
          ? t(($) => $.settings.teamNative.inviteEmailUnavailable)
          : undefined
      : duplicate
        ? t(($) => $.settings.teamEditor.duplicateEmail)
        : validationIssue?.message;
  const invalidField =
    duplicate || validationIssue?.path[0] === "email"
      ? "email"
      : validationIssue?.path[0] === "name"
        ? "name"
        : undefined;
  return (
    <TeamSheet
      open
      invite
      title={t(($) => $.settings.invite)}
      description={t(($) => $.settings.teamNative.inviteDescription)}
      recipientPicker={
        selected ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              autoFocus
              isDisabled={locked}
              onPress={() => {
                attempt.current = undefined;
                setFailure(undefined);
                setSelected(undefined);
                setSearchOpen(true);
              }}
            >
              {t(($) => $.settings.teamNative.changeInvitePerson)}
            </Button>
          </div>
        ) : created ? undefined : searchOpen ? (
          <TeamInvitePersonPicker
            scope={scope}
            directory={directory}
            disabled={locked}
            onSelected={(person) => {
              attempt.current = undefined;
              setFailure(undefined);
              setSelected(person);
              setSearchOpen(false);
            }}
          />
        ) : (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              isDisabled={locked}
              onPress={() => setSearchOpen(true)}
            >
              {t(($) =>
                directory ? $.settings.teamNative.searchOrganization : $.settings.teamNative.search,
              )}
            </Button>
          </div>
        )
      }
      identity={
        selected
          ? {
              name: selectedDetails?.display_name ?? selected.display_name,
              email: selectedEmail ?? "",
            }
          : { name: values.name, email: values.email }
      }
      invalidField={failure || selected ? undefined : invalidField}
      onNameChange={created || selected ? undefined : (value) => form.setFieldValue("name", value)}
      onEmailChange={
        created || selected ? undefined : (value) => form.setFieldValue("email", value)
      }
      roles={inviteRoles.map((role) => ({
        key: role,
        label: t(($) => $.settings.teamNative.roles[role]),
        description:
          role === "center_manager"
            ? t(($) => $.settings.teamNative.centerManagerDescription)
            : t(($) => $.settings.teamNative.staffDescription),
        selected: values[role],
        writable: !created && (role !== "center_manager" || canManageManagers),
      }))}
      rolesUnread={false}
      effects={effects}
      onRole={(role, selected) => {
        if (role === "center_manager" || role === "staff") {
          form.setFieldValue(role, selected);
        }
      }}
      onReview={() => {
        void form.handleSubmit();
      }}
      onClose={onClose}
      dirty={canSend}
      submitLabel={t(($) => $.settings.teamEditor.sendInvite)}
      error={error}
      locked={locked}
      canCheckResult={uncertain && !busy}
    />
  );
}
