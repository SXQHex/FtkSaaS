import { useQuery } from "@tanstack/react-query";
import { readClosureImpact } from "./closure";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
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
    queryFn: ({ signal }) => readClosureImpact(scope, record.resource, record.interval, signal),
    enabled: record.state === "active" || record.state === "pending",
    retry: false,
  });
  const shown = impact.isSuccess
    ? {
        ...data,
        closures: data.closures.map((row) =>
          row.id === record.id ? { ...row, affectedSessions: impact.data.total } : row,
        ),
      }
    : data;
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
      data={shown}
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
            {t(($) => $.studio.lifecycle.cancelClosure)}
          </Button>
        ) : undefined
      }
    />
  );
}
