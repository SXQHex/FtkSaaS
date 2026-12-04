import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon, CheckIcon } from "lucide-react";
import { Button } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import {
  MergeComparisonCard,
  MergeImpactCard,
  type MergeReviewActions,
} from "./merge-review-cards";

export type MergeFilter = "pending" | "completed" | "approvals";

export interface MergeListItem {
  id: string;
  name: string;
  description: string;
  detail: string | null;
}

export type MergeComparisonField =
  | "name"
  | "email"
  | "phone"
  | "account"
  | "status"
  | "rights"
  | "reservations"
  | "debt"
  | "documents";

export interface MergeDetail {
  id: string;
  title: string;
  description: string;
  records: [{ name: string; description: string }, { name: string; description: string }];
  comparison: { field: MergeComparisonField; values: [string | null, string | null] }[];
  effects: { label: string; value: string; description: string | null }[];
  blockers: string[];
  notice?: string;
  completed?: boolean;
  profileAction?: ReactNode;
}

interface MergeViewProps extends MergeReviewActions {
  items: MergeListItem[];
  selectedId?: string;
  filter: MergeFilter;
  pendingLabel: string | null;
  detail?: MergeDetail;
  keptRecord: "0" | "1";
  state: "loading" | "ready" | "error";
  approvalsAvailable: boolean;
  selectionControls?: ReactNode;
  listActions?: ReactNode;
  scope: { orgId: string; centerId: string };
  onFilter: (filter: MergeFilter) => void;
  onSelect: (id: string) => void;
  onKeep?: (record: "0" | "1") => void;
  onRetry: () => void;
  onManual?: () => void;
}

export function MergeView({
  items,
  selectedId,
  filter,
  pendingLabel,
  detail,
  keptRecord,
  state,
  approvalsAvailable,
  selectionControls,
  listActions,
  scope,
  onFilter,
  onSelect,
  onKeep,
  onRetry,
  onManual,
  ...review
}: MergeViewProps) {
  const { t } = useTranslation();
  const { locked } = review;
  const isEmpty = state === "ready" && !items.length;
  return (
    <div className="flex w-full min-w-0 max-w-[76rem] flex-col gap-4 pt-5 ps-[max(1rem,env(safe-area-inset-left,0px))] pe-[max(1rem,env(safe-area-inset-right,0px))] pb-12 text-sm leading-[1.5] min-[901px]:ps-[max(2rem,env(safe-area-inset-left,0px))] min-[901px]:pe-[max(2rem,env(safe-area-inset-right,0px))]">
      <div>
        <Link
          to="/o/$orgId/c/$centerId/people"
          params={scope}
          disabled={locked}
          className="mb-2 inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {t(($) => $.people.title)}
        </Link>
        <header className="w-fit">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => $.peopleMerge.title)}
          </h1>
          <p className="mt-1 text-muted-foreground">{t(($) => $.peopleMerge.description)}</p>
        </header>
      </div>
      {selectionControls}
      <div className="grid min-w-0 items-start gap-4 min-[1181px]:grid-cols-[21rem_minmax(0,1fr)]">
        <Card className="min-w-0 gap-0 overflow-hidden py-0">
          <CardHeader className="flex flex-wrap items-center gap-2 px-5 py-3">
            <ToggleGroup
              variant="segmented"
              size="segmented"
              spacing={0.5}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[filter]}
              onSelectionChange={(keys) => {
                const key = [...keys][0];
                if (key === "pending" || key === "completed" || key === "approvals") onFilter(key);
              }}
              isDisabled={locked}
              aria-label={t(($) => $.peopleMerge.filterLabel)}
            >
              {(["pending", "completed"] as const).map((key) => (
                <ToggleGroupItem key={key} id={key}>
                  {t(($) => $.peopleMerge.filters[key])}
                </ToggleGroupItem>
              ))}
              {(approvalsAvailable || filter === "approvals") && (
                <ToggleGroupItem id="approvals">
                  {t(($) => $.peopleMerge.filters.approvals)}
                </ToggleGroupItem>
              )}
            </ToggleGroup>
          </CardHeader>
          <CardContent className="px-0">
            {state === "loading" ? (
              <Empty className="px-5 py-7">
                <EmptyDescription role="status">{t(($) => $.peopleMerge.loading)}</EmptyDescription>
              </Empty>
            ) : state === "error" ? (
              <Empty className="px-5 py-7">
                <EmptyDescription role="status">
                  {t(($) => $.peopleMerge.readError)}
                </EmptyDescription>
                <Button variant="outline-subtle" onPress={onRetry}>
                  {t(($) => $.people.refresh)}
                </Button>
              </Empty>
            ) : isEmpty ? (
              <Empty className="px-5 py-7">
                <EmptyDescription>{t(($) => $.peopleMerge.empty[filter])}</EmptyDescription>
                {onManual && (
                  <Button variant="outline-subtle" size="sm" onPress={onManual}>
                    {t(($) => $.peopleMerge.pairTitle)}
                  </Button>
                )}
              </Empty>
            ) : (
              <ToggleGroup
                orientation="vertical"
                spacing={0}
                selectionMode="single"
                disallowEmptySelection
                selectedKeys={selectedId ? [selectedId] : []}
                onSelectionChange={(keys) => {
                  const id = [...keys][0];
                  if (typeof id === "string") onSelect(id);
                }}
                isDisabled={locked}
                aria-label={t(($) => $.peopleMerge.listLabel)}
                className="w-full"
              >
                {items.map((item) => (
                  <ToggleGroupItem
                    key={item.id}
                    id={item.id}
                    className="h-auto w-full justify-start rounded-none! border-t px-4! py-3 text-left leading-[1.5] whitespace-normal data-selected:bg-accent data-selected:text-accent-foreground"
                  >
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex items-center gap-2">
                        <Avatar size="sm">
                          <AvatarFallback>
                            {item.name
                              .split(/\s+/u)
                              .map((part) => part[0])
                              .slice(0, 2)
                              .join("")}
                          </AvatarFallback>
                        </Avatar>
                        <span className="wrap-anywhere">{item.name}</span>
                      </span>
                      <span className="text-xs leading-[1.5] font-normal text-muted-foreground">
                        {item.description}
                      </span>
                      {item.detail && (
                        <span className="text-xs leading-[1.5] font-normal text-muted-foreground">
                          {item.detail}
                        </span>
                      )}
                    </span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </CardContent>
          {pendingLabel && (
            <CardFooter className="flex-wrap justify-between gap-2 border-t px-5 py-2.5 text-[0.8125rem] leading-[1.5] text-muted-foreground [.border-t]:pt-2.5">
              {pendingLabel}
              {listActions}
            </CardFooter>
          )}
        </Card>
        <div className="flex min-w-0 flex-col gap-4" aria-busy={state === "loading"}>
          {!detail ? (
            <Card className="py-0">
              <CardContent className="px-5 py-10">
                <Empty className="p-0">
                  <EmptyDescription>
                    {isEmpty && filter === "pending"
                      ? t(($) => $.peopleMerge.noPairs)
                      : isEmpty && filter === "completed"
                        ? t(($) => $.peopleMerge.noHistory)
                        : t(($) => $.peopleMerge.selectPrompt)}
                  </EmptyDescription>
                </Empty>
              </CardContent>
            </Card>
          ) : detail.completed ? (
            <Card className="py-0">
              <CardContent className="flex flex-col items-start gap-3 px-5 pt-3.5 pb-4">
                <Alert role="status">
                  <CheckIcon />
                  <AlertDescription>
                    {detail.notice ?? t(($) => $.peopleMerge.completed)}
                  </AlertDescription>
                </Alert>
                {detail.profileAction}
              </CardContent>
            </Card>
          ) : (
            <>
              <MergeComparisonCard
                detail={detail}
                keptRecord={keptRecord}
                locked={locked}
                onKeep={onKeep}
              />
              <MergeImpactCard detail={detail} keptRecord={keptRecord} {...review} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
