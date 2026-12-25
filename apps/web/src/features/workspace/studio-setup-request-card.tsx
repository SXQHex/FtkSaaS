import { cacheVerifiedReadback } from "../../lib/cache-invalidation";
import { useEffect, useId, useRef, useState } from "react";
import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ftksaas/ui/components/card";
import { Field, FieldError, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { z } from "zod";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { EventCommandNotice } from "../events/event-command-notice";
import { useMemberCommand } from "../member-profile/use-member-command";
import { SettingsReviewDialog } from "../settings/settings-review-dialog";
import {
  openStudioSetup,
  readOwnStudioSetup,
  readStudioSetupReceipt,
  readStudioSetupResult,
  studioSetupIntent,
  studioSetupName,
} from "./studio-setup-request";

export function StudioSetupRequestCard({
  accountId,
  eligible,
  onLockChange,
  onOrganizationReady,
}: {
  accountId: string;
  eligible: boolean;
  onLockChange: (locked: boolean) => void;
  onOrganizationReady: (id: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  const router = useRouter();
  const fieldId = useId(),
    headingId = useId();
  const field = useRef<HTMLInputElement>(null);
  const refreshing = useRef(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(false);
  const [intent, setIntent] = useState<ReturnType<typeof studioSetupIntent>>();
  const [accepted, setAccepted] = useState(false);
  const queryKey = ["studio-setup-own", accountId];
  const query = useQuery({
    queryKey,
    queryFn: (context) => readOwnStudioSetup(accountId, context),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const command = useMemberCommand({
    write: openStudioSetup,
    readReceipt: readStudioSetupReceipt,
    readResult: readStudioSetupResult,
    onRefresh: async (result) => {
      await cacheVerifiedReadback(queries, queryKey, result);
    },
    onAccessLost: (cause) => {
      const code =
        cause instanceof BackendError
          ? cause.code
          : cause instanceof Error
            ? cause.message
            : undefined;
      if (code !== "AUTH_REQUIRED" && code !== "SESSION_REVOKED" && code !== "ACCOUNT_CHANGED")
        return false;
      void router.invalidate();
      return true;
    },
  });
  useEffect(() => {
    onLockChange(command.locked);
    return () => onLockChange(false);
  }, [command.locked, onLockChange]);
  async function refresh() {
    if (refreshing.current || command.locked) return;
    refreshing.current = true;
    setChecking(true);
    setError(false);
    try {
      const result = await query.refetch({ throwOnError: true });
      const organization = result.data?.current?.organization_id;
      if (organization) await onOrganizationReady(organization);
    } catch {
      setError(true);
    } finally {
      refreshing.current = false;
      setChecking(false);
    }
  }
  const closeReview = () => {
    if (command.locked) return;
    command.reset();
    setAccepted(false);
    setIntent(undefined);
  };
  useCompletion(command.state === "saved" ? t(($) => $.studioSetup.sent) : undefined, closeReview);
  const data = !query.isError ? query.data : undefined;
  const current = data?.current;
  const locked = checking || command.locked;
  const form = useForm({
    defaultValues: { name: "" },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: { onDynamic: z.object({ name: studioSetupName }) },
    onSubmitInvalid: () => field.current?.focus(),
    onSubmit: ({ value }) => {
      if (
        locked ||
        query.isFetching ||
        intent ||
        !eligible ||
        !data ||
        current ||
        command.unavailable
      )
        return;
      setIntent(studioSetupIntent(accountId, value.name, data));
    },
  });
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>
          <h2 id={headingId}>{t(($) => $.studioSetup.title)}</h2>
        </CardTitle>
        <CardDescription>{t(($) => $.studioSetup.description)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.isPending ? (
          <p role="status">{t(($) => $.studioSetup.loading)}</p>
        ) : (
          <>
            {(error || query.isError) && (
              <Alert variant="destructive">
                <AlertDescription>{t(($) => $.studioSetup.readError)}</AlertDescription>
              </Alert>
            )}
            {current && (
              <div role="status" className="space-y-1">
                <p className="font-medium wrap-anywhere">{current.name}</p>
                <p className="text-muted-foreground">
                  {t(($) =>
                    current.state === "pending" ? $.studioSetup.pending : $.studioSetup.fulfilled,
                  )}
                </p>
              </div>
            )}
            {(current || query.isError) && (
              <Button
                variant="outline"
                isDisabled={locked || query.isFetching}
                onPress={() => void refresh()}
              >
                {t(($) => $.studioSetup.refresh)}
              </Button>
            )}
            {data && !current && eligible && !command.unavailable && (
              <form
                method="post"
                noValidate
                aria-labelledby={headingId}
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void form.handleSubmit();
                }}
              >
                <form.Field name="name">
                  {(name) => {
                    const invalid = name.state.meta.isTouched && !name.state.meta.isValid;
                    return (
                      <Field className="max-w-lg" data-invalid={invalid || undefined}>
                        <FieldLabel htmlFor={fieldId}>{t(($) => $.studioSetup.name)}</FieldLabel>
                        <Input
                          id={fieldId}
                          name={name.name}
                          ref={field}
                          required
                          maxLength={200}
                          autoComplete="organization"
                          aria-invalid={invalid}
                          aria-describedby={invalid ? fieldId + "-error" : undefined}
                          disabled={locked}
                          value={name.state.value}
                          onChange={(event) => name.handleChange(event.target.value)}
                          onBlur={name.handleBlur}
                        />
                        {invalid && (
                          <FieldError id={fieldId + "-error"}>
                            {t(($) => $.studioSetup.nameError)}
                          </FieldError>
                        )}
                      </Field>
                    );
                  }}
                </form.Field>
                <Button type="submit" isDisabled={locked || query.isFetching}>
                  {t(($) => $.studioSetup.review)}
                </Button>
              </form>
            )}
          </>
        )}
      </CardContent>
      {intent && (
        <SettingsReviewDialog
          open
          title={t(($) => $.studioSetup.review)}
          description={t(($) => $.studioSetup.description)}
          rows={[{ id: "name", title: t(($) => $.studioSetup.name), detail: intent.name }]}
          accepted={accepted}
          onAccepted={setAccepted}
          locked={command.locked}
          pending={command.busy}
          onClose={closeReview}
          onApply={
            eligible && command.state === "ready" && !current && !query.isError
              ? () => void command.start(intent)
              : undefined
          }
          applyLabel={t(($) => $.studioSetup.submit)}
          recoveryActions={
            <EventCommandNotice
              command={command}
              onReload={() => {
                closeReview();
                void refresh();
              }}
            />
          }
        />
      )}
    </Card>
  );
}
