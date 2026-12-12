import type { ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ftksaas/ui/components/dialog";
import { StateView } from "../states/state-view";
import type { ClientScope } from "../../lib/scoped-backend";
import { readPerson } from "../people/people";
import { automationDiscoveryKey, type AutomationQueueJob } from "./automation-discovery";
import type { AutomationHistoryRow } from "./automation-view";

export function AutomationJobDetails({
  scope,
  detail,
  jobs,
  error,
  retryError,
  locked,
  onClose,
  onReload,
  onRetry,
  pagination,
}: {
  scope: ClientScope;
  detail: AutomationHistoryRow;
  jobs?: AutomationQueueJob[];
  error: boolean;
  retryError: boolean;
  locked: boolean;
  onClose: () => void;
  onReload: () => void;
  onRetry: (id: string) => void;
  pagination?: ReactNode;
}) {
  const { t } = useTranslation();
  const visibleJobs = error ? undefined : jobs;
  const retryable =
    visibleJobs?.filter((job) => job.state === "failed" && job.retry_available) ?? [];
  const singleRetry = retryable.length === 1 ? retryable[0] : undefined;
  const personIds = [...new Set(visibleJobs?.map((job) => job.person_id))];
  const names = useQueries({
    queries: personIds.map((id) => ({
      queryKey: [...automationDiscoveryKey(scope), "job-person", id],
      queryFn: async (context) => (await readPerson(scope, id, {}, context)).display_name,
      retry: false,
      refetchOnWindowFocus: false,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, index) => {
          const id = personIds[index];
          return id && !result.isError && result.data ? [[id, result.data] as const] : [];
        }),
      ),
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
      overlayClassName="bg-black/45 backdrop-blur-none"
      className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto rounded-(--radius-card) border bg-card p-0 text-card-foreground ring-0 sm:max-w-104 dark:ring-0"
    >
      <DialogHeader className="px-5 pt-4">
        <DialogTitle>{t(($) => $.automation.jobDetailTitle)}</DialogTitle>
      </DialogHeader>
      <div className="grid gap-3 px-5 pt-3.5 pb-4">
        <DialogDescription>
          {detail.automation} · {detail.when} · {detail.initiator}
        </DialogDescription>
        {error ? (
          <StateView
            kind="error"
            compact
            headingLevel={3}
            description={t(($) => $.automation.readError)}
            actions={
              <Button variant="outline" isDisabled={locked} onPress={onReload}>
                {t(($) => $.auth.retry)}
              </Button>
            }
          />
        ) : !jobs ? (
          <StateView kind="loading" compact headingLevel={3} />
        ) : jobs.length ? (
          <ul className="divide-y rounded-[0.625rem] border">
            {jobs.map((job, index) => (
              <li key={job.id} className="grid gap-0.5 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span>
                    {names.get(job.person_id) ??
                      t(($) => $.automation.jobMember, { number: index + 1 })}
                  </span>
                  <span className="text-muted-foreground">
                    {t(($) => $.automation.jobStates[job.state])}
                  </span>
                </div>
                {job.result_reference && (
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {t(($) => $.automation.jobResults[job.result_reference!.type])}
                    <span className="block font-mono text-xs wrap-anywhere">
                      {job.result_reference.id}
                    </span>
                  </p>
                )}
                {job.email_job && <JobEmailStatus email={job.email_job} />}
                {job.safe_error_code && (
                  <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
                    {job.safe_error_code}
                  </p>
                )}
                {job.attempts > 1 && (
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {t(($) => $.automation.jobAttempts, { count: job.attempts })}
                  </p>
                )}
                {retryable.length > 1 && job.state === "failed" && job.retry_available && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-1 justify-self-start"
                    isDisabled={locked}
                    onPress={() => onRetry(job.id)}
                  >
                    {t(($) => $.automation.retry)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t(($) => $.automation.empty)}</p>
        )}
        {pagination}
        {retryError && (
          <p role="alert" className="text-destructive">
            {t(($) => $.automation.readError)}
          </p>
        )}
      </div>
      <DialogFooter className="flex-row flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t bg-muted/50 px-5 py-2.5">
        <DialogClose variant="outline-subtle" isDisabled={locked}>
          {t(($) => $.automation.close)}
        </DialogClose>
        {singleRetry && (
          <Button isDisabled={locked} onPress={() => onRetry(singleRetry.id)}>
            {t(($) => $.automation.retryFailedJob)}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

const deliveryLabels = {
  delivered: "delivered",
  bounced: "undelivered",
  complained: "undelivered",
  failed: "undelivered",
  accepted: "deliveryWaiting",
  delayed: "deliveryWaiting",
} as const;

function JobEmailStatus({ email }: { email: NonNullable<AutomationQueueJob["email_job"]> }) {
  const { t } = useTranslation();
  const accepted = email.state === "succeeded";
  const acceptance = accepted
    ? "accepted"
    : email.state === "failed" || email.state === "cancelled"
      ? "notAccepted"
      : "waiting";
  const evidence = email.email_delivery?.state;
  const delivery = evidence ? deliveryLabels[evidence] : accepted ? "deliveryWaiting" : null;
  return (
    <p className="text-[0.8125rem] text-muted-foreground">
      {t(($) => $.automation.email[acceptance])}
      {delivery && ` · ${t(($) => $.automation.email[delivery])}`}
    </p>
  );
}
