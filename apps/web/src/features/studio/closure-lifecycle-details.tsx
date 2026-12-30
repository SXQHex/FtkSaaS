import { useQuery } from "@tanstack/react-query";
import { temporaryReadRetry } from "../../lib/backend";
import { readClosureImpact } from "./closure";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { ClosureImpact } from "./closure-impact";
import { StudioSheets } from "./studio-sheets";
import { ResourceLifecycleController } from "./resource-lifecycle-controller";
import type { LeaveDecision } from "./resource-lifecycle";
import type { ClosureRecord } from "./studio-reads";
import type { StudioScope } from "./studio";
import type { StudioViewData } from "./studio-view";

export function ClosureLifecycleDetails({
  scope,
  record,
  data,
  canDecideLeave,
  timezone,
  onClose,
  onRefresh,
  onLockChange,
}: {
  scope: StudioScope;
  record: ClosureRecord;
  data: StudioViewData;
  canDecideLeave: boolean;
  timezone?: string;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onLockChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const [action, setAction] = useState<"cancel" | LeaveDecision>();
  const impact = useQuery({
    queryKey: ["studio-closure-impact", scope, record.id, record.interval],
    queryFn: (context) => readClosureImpact(scope, record.resource, record.interval, context),
    enabled: record.state === "active" || record.state === "pending",
    ...temporaryReadRetry,
  });
  if (action)
    return (
      <ResourceLifecycleController
        scope={scope}
        selection={{
          kind: "closure",
          decision: action === "cancel" ? undefined : action,
          id: record.id,
          resource: record.resource,
          label:
            data.closures.find((item) => item.id === record.id)?.scope ??
            t(($) => $.studio.unavailableResource),
        }}
        timezone={timezone}
        onClose={onClose}
        onRefresh={onRefresh}
        onLockChange={onLockChange}
      />
    );
  return (
    <StudioSheets
      selection={{ kind: "closure", id: record.id }}
      data={data}
      closureEffect={
        (record.state === "active" || record.state === "pending") && (
          <ClosureImpact impact={impact} timezone={timezone} />
        )
      }
      onClose={onClose}
      footerActions={
        canDecideLeave && record.state === "pending" && record.resource.kind === "person" ? (
          <>
            <Button variant="outline" onPress={() => setAction("reject")}>
              {t(($) => $.studio.lifecycle.rejectLeave)}
            </Button>
            <Button onPress={() => setAction("approve")}>
              {t(($) => $.studio.lifecycle.approveLeave)}
            </Button>
          </>
        ) : record.state === "active" ? (
          <Button variant="destructive" onPress={() => setAction("cancel")}>
            {record.resource.kind === "person"
              ? t(($) => $.studio.leave.cancel)
              : t(($) => $.studio.lifecycle.cancelClosure)}
          </Button>
        ) : undefined
      }
    />
  );
}
