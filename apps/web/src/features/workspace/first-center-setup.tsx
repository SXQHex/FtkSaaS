import { useEffect, useId, useRef, useState } from "react";
import { revalidateLogic, useForm, useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { BackendError, temporaryReadRetry } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import { workspaceRoles, type readWorkspace } from "./workspace";
import { invalidateWorkspace } from "./workspace-query";
import type { ClientScope } from "../../lib/scoped-backend";
import { eligibleDisciplines, readStudioRooms } from "../studio/studio";
import { readDisciplineCatalog } from "../settings/discipline-reader";
import { readOrganizationSettingsCatalog } from "../settings/settings-reader";
import { useMemberCommand } from "../member-profile/use-member-command";
import {
  centerDraftSchema,
  centerCreateIntent,
  writeCenter,
  centerCreateReceipt,
  readCreatedCenter,
} from "./center-create";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@ftksaas/ui/components/card";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import { FieldGroup, Field, FieldLabel, FieldError } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Progress, ProgressLabel } from "@ftksaas/ui/components/progress";
import { Skeleton } from "@ftksaas/ui/components/skeleton";

const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];
const steps = ["studio", "resources", "review"] as const;
type SetupStep = (typeof steps)[number];

function SetupLoading() {
  const { t } = useTranslation();
  return (
    <Card aria-busy="true">
      <p role="status" className="sr-only">
        {t(($) => $.centerSetup.loading)}
      </p>
      <CardContent aria-hidden="true" className="grid gap-3">
        <Skeleton className="h-5 w-44 max-w-full" />
        <Skeleton className="h-9 w-36 max-w-full" />
      </CardContent>
    </Card>
  );
}

function NextCenterSetup({ scope }: { scope: ClientScope }) {
  const { t } = useTranslation();
  const resources = useQuery({
    queryKey: ["center-setup-resources", scope],
    queryFn: async (context) => {
      const [rooms, disciplines] = await Promise.all([
        readStudioRooms(scope, context),
        readDisciplineCatalog(scope, "center", context),
      ]);
      return {
        roomMissing: !rooms.some((room) => room.active),
        disciplineMissing: eligibleDisciplines(disciplines).length === 0,
      };
    },
    ...temporaryReadRetry,
  });
  if (resources.isPending) return <SetupLoading />;
  const base = `/o/${encodeURIComponent(scope.orgId)}/c/${encodeURIComponent(scope.centerId)}/settings`;
  if (!resources.isError && !resources.data.roomMissing && !resources.data.disciplineMissing)
    return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t(($) => $.centerSetup.steps.resources)}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-3">
        {resources.isError ? (
          <Alert>
            <AlertDescription>{t(($) => $.centerSetup.resourceReadError)}</AlertDescription>
            <Button
              variant="outline"
              onPress={() => void resources.refetch()}
              isDisabled={resources.isFetching}
            >
              {t(($) => $.auth.retry)}
            </Button>
          </Alert>
        ) : (
          <>
            {resources.data.roomMissing && (
              <LinkButton variant="outline" href={`${base}?section=salonlar`}>
                {t(($) => $.centerSetup.room)}
              </LinkButton>
            )}
            {resources.data.disciplineMissing && (
              <LinkButton variant="outline" href={`${base}?section=genel`}>
                {t(($) => $.centerSetup.discipline)}
              </LinkButton>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
export function FirstCenterSetup({
  accountId,
  organizationId,
  centerId,
  workspace,
  onLockChange,
}: {
  accountId: string;
  organizationId?: string;
  centerId?: string;
  workspace?: Awaited<ReturnType<typeof readWorkspace>>;
  onLockChange: (value: boolean) => void;
}) {
  const { t } = useTranslation(),
    queries = useQueryClient(),
    router = useRouter(),
    id = useId();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<SetupStep>("studio");
  const [created, setCreated] = useState<Awaited<ReturnType<typeof readCreatedCenter>>["center"]>();
  const formElement = useRef<HTMLFormElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const entry = useRef<HTMLButtonElement>(null);
  const org = workspace?.selected;
  const activeCenter = workspace?.centers.find(
    (center) => center.id === centerId && center.state === "active" && center.accessible,
  );
  const resourceScope =
    org &&
    org.id === organizationId &&
    org.access_mode === "normal" &&
    activeCenter &&
    workspaceRoles(workspace, activeCenter.id).includes("center_manager")
      ? { accountId, orgId: org.id, centerId: activeCenter.id }
      : undefined;
  const initial =
    !!org &&
    org.id === organizationId &&
    org.access_mode !== "closed" &&
    !workspace!.centers.length;
  const catalog = useQuery({
    queryKey: ["first-center-authority", accountId, organizationId],
    queryFn: (context) =>
      readOrganizationSettingsCatalog({ accountId, orgId: organizationId! }, context),
    enabled: initial,
    retry: false,
  });
  const allowed =
    initial &&
    catalog.data?.state === "known" &&
    catalog.data.catalog.fields.some((row) => row.key === "address" && row.writable);
  useEffect(() => {
    const error = catalog.error;
    const code =
      error instanceof BackendError ? error.code : error instanceof Error ? error.message : "";
    if (["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED"].includes(code))
      void router.invalidate();
  }, [catalog.error, router]);
  const unavailable = initial && catalog.isError;
  const command = useMemberCommand({
    write: writeCenter,
    readReceipt: centerCreateReceipt,
    readResult: readCreatedCenter,
    onRefresh: async (result) => {
      setCreated(result.center);
      // Keep the owned command result, but never publish its old-session
      // workspace snapshot over the current session's shared Query data.
      await invalidateWorkspace(queries, accountId);
    },
    onAccessLost: (error) => {
      const code =
        error instanceof BackendError ? error.code : error instanceof Error ? error.message : "";
      if (!["AUTH_REQUIRED", "SESSION_REVOKED", "ACCOUNT_CHANGED"].includes(code)) return false;
      void router.invalidate();
      return true;
    },
  });
  const locked = command.locked;
  const form = useForm({
    defaultValues: { name: "", timezone: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: centerDraftSchema },
    onSubmitInvalid: ({ value }) => {
      setStep("studio");
      const field = centerDraftSchema.shape.name.safeParse(value.name).success
        ? "timezone"
        : "name";
      (formElement.current?.elements.namedItem(field) as HTMLElement | null)?.focus();
    },
    onSubmit: ({ value }) => {
      if (!allowed || locked || !organizationId) return;
      if (step === "studio") {
        setStep("resources");
        return;
      }
      if (step === "resources") {
        setStep("review");
        return;
      }
      void command.start(centerCreateIntent({ accountId, orgId: organizationId }, value));
    },
  });
  const draft = useStore(form.store, (state) => state.values);
  useEffect(() => {
    onLockChange(locked);
    return () => onLockChange(false);
  }, [locked, onLockChange]);
  useEffect(() => {
    if (step !== "studio") stepHeading.current?.focus();
  }, [step]);
  function closeSetup() {
    if (locked) return;
    command.reset();
    setOpen(false);
    setStep("studio");
    form.reset();
    entry.current?.focus();
  }
  useCompletion(
    command.state === "saved" ? t(($) => $.centerSetup.completed) : undefined,
    closeSetup,
  );
  if (initial && catalog.isPending && !locked) return <SetupLoading />;
  if (!allowed && !created && !locked && !unavailable)
    return resourceScope ? <NextCenterSetup scope={resourceScope} /> : null;
  function clearRejected() {
    if (["rejected", "stale"].includes(command.state)) command.reset();
  }
  const state = command.state;
  const notice =
    state === "ready" || state === "writing" || state === "saved"
      ? null
      : t(($) => $.centerSetup.states[state]);
  const stepNumber = steps.indexOf(step) + 1;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t(($) => $.centerSetup.title)}</h2>
        </CardTitle>
        <CardDescription>
          {created ? t(($) => $.centerSetup.savedHint) : t(($) => $.centerSetup.description)}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {unavailable ? (
          <Alert role="alert" variant="destructive">
            <AlertDescription>
              {t(($) => $.centerSetup.authorityUnavailable)}{" "}
              <Button
                variant="outline"
                isDisabled={catalog.isFetching}
                onPress={() => {
                  void catalog.refetch();
                }}
              >
                {t(($) => $.auth.retry)}
              </Button>
            </AlertDescription>
          </Alert>
        ) : created ? (
          <LinkButton href={`/o/${organizationId}/c/${created.id}/settings`} variant="outline">
            {t(($) => $.centerSetup.settings)}
          </LinkButton>
        ) : (
          <Button ref={entry} onPress={() => setOpen(true)} isDisabled={locked}>
            {t(($) => $.centerSetup.action)}
          </Button>
        )}
        <Sheet
          isOpen={open}
          isDismissable={!locked}
          isKeyboardDismissDisabled={locked}
          onOpenChange={(value) => {
            if (!value) closeSetup();
          }}
          showCloseButton={false}
          className="w-full sm:max-w-lg"
        >
          <SheetHeader>
            <SheetTitle id={id + "-title"}>{t(($) => $.centerSetup.action)}</SheetTitle>
            <SheetDescription>{org?.name}</SheetDescription>
            <Progress value={stepNumber} minValue={0} maxValue={steps.length}>
              <ProgressLabel>
                {t(($) => $.centerSetup.step, { step: stepNumber, total: steps.length })}
              </ProgressLabel>
            </Progress>
          </SheetHeader>
          <form
            id={id}
            ref={formElement}
            className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto px-6 py-4"
            aria-labelledby={id + "-title"}
            method="post"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.handleSubmit();
            }}
          >
            <h3 ref={stepHeading} tabIndex={-1} className="text-lg font-semibold">
              {t(($) => $.centerSetup.steps[step])}
            </h3>
            {step === "studio" && (
              <FieldGroup>
                <form.Field name="name">
                  {(field) => {
                    const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
                    return (
                      <Field data-invalid={invalid || undefined}>
                        <FieldLabel htmlFor={id + "-name"}>
                          {t(($) => $.centerSetup.name)}
                        </FieldLabel>
                        <Input
                          id={id + "-name"}
                          name={field.name}
                          autoFocus
                          autoComplete="organization"
                          enterKeyHint="next"
                          required
                          value={field.state.value}
                          disabled={locked}
                          aria-invalid={invalid}
                          aria-describedby={invalid ? id + "-name-error" : undefined}
                          onChange={(event) => {
                            field.handleChange(event.target.value);
                            clearRejected();
                          }}
                          onBlur={field.handleBlur}
                        />
                        {invalid && (
                          <FieldError id={id + "-name-error"}>
                            {t(($) => $.centerSetup.nameRequired)}
                          </FieldError>
                        )}
                      </Field>
                    );
                  }}
                </form.Field>
                <form.Field name="timezone">
                  {(field) => {
                    const invalid = field.state.meta.isTouched && !field.state.meta.isValid;
                    return (
                      <Field data-invalid={invalid || undefined}>
                        <FieldLabel htmlFor={id + "-zone"}>
                          {t(($) => $.centerSetup.timezone)}
                        </FieldLabel>
                        <NativeSelect
                          id={id + "-zone"}
                          name={field.name}
                          required
                          value={field.state.value}
                          disabled={locked}
                          aria-invalid={invalid}
                          aria-describedby={invalid ? id + "-zone-error" : undefined}
                          onChange={(event) => {
                            field.handleChange(event.target.value);
                            clearRejected();
                          }}
                          onBlur={field.handleBlur}
                        >
                          <NativeSelectOption value="">
                            {t(($) => $.centerSetup.chooseTimezone)}
                          </NativeSelectOption>
                          {zones.map((zone) => (
                            <NativeSelectOption key={zone} value={zone}>
                              {zone}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                        {invalid && (
                          <FieldError id={id + "-zone-error"}>
                            {t(($) => $.centerSetup.zoneRequired)}
                          </FieldError>
                        )}
                      </Field>
                    );
                  }}
                </form.Field>
              </FieldGroup>
            )}
            {step === "resources" && (
              <div className="space-y-3">
                <p>{t(($) => $.centerSetup.resourcesHint)}</p>
                <dl className="space-y-3">
                  <div>
                    <dt className="font-medium">{t(($) => $.centerSetup.room)}</dt>
                    <dd className="text-muted-foreground">{t(($) => $.centerSetup.roomHint)}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">{t(($) => $.centerSetup.discipline)}</dt>
                    <dd className="text-muted-foreground">
                      {t(($) => $.centerSetup.disciplineHint)}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
            {step === "review" && (
              <dl className="grid gap-3">
                <div>
                  <dt className="text-muted-foreground">{t(($) => $.centerSetup.name)}</dt>
                  <dd className="font-medium wrap-anywhere">{draft.name.trim()}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t(($) => $.centerSetup.timezone)}</dt>
                  <dd className="font-medium wrap-anywhere">{draft.timezone}</dd>
                </div>
              </dl>
            )}
            {notice && (
              <Alert
                role="status"
                variant={command.state === "rejected" ? "destructive" : "default"}
              >
                <AlertDescription>{notice}</AlertDescription>
              </Alert>
            )}
          </form>
          <SheetFooter className="flex-wrap">
            {["unknown", "pending"].includes(command.state) && (
              <Button
                variant="outline"
                onPress={() => {
                  void command.retry();
                }}
                isDisabled={command.busy}
              >
                {t(($) => $.finance.retrySame)}
              </Button>
            )}
            {["unknown", "pending", "saved-unread"].includes(command.state) && (
              <Button
                variant="outline"
                onPress={() => {
                  void command.readReceipt();
                }}
                isDisabled={command.busy}
              >
                {t(($) => $.finance.readResult)}
              </Button>
            )}
            {step !== "studio" && !created && !locked && (
              <Button
                variant="outline"
                onPress={() => setStep(step === "review" ? "resources" : "studio")}
              >
                {t(($) => $.centerSetup.back)}
              </Button>
            )}
            <Button variant="ghost" onPress={closeSetup} isDisabled={locked}>
              {t(($) => $.centerSetup.later)}
            </Button>
            {(command.busy || ["ready", "rejected", "stale"].includes(command.state)) && (
              <PendingButton
                pending={command.busy}
                type="submit"
                form={id}
                isDisabled={locked || !allowed}
              >
                {step === "review"
                  ? t(($) => $.centerSetup.action)
                  : t(($) => $.centerSetup.continue)}
              </PendingButton>
            )}
          </SheetFooter>
        </Sheet>
      </CardContent>
    </Card>
  );
}
