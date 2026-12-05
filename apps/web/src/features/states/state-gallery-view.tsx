import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@ftksaas/ui/components/dialog";
import { Button } from "@ftksaas/ui/components/button";
import { Spinner } from "@ftksaas/ui/components/spinner";
import { StateCatalogue } from "./state-catalogue";
import { StateView, type StateKind } from "./state-view";
import { PlanLimitState } from "./plan-limit-state";
export function StateGalleryView({
  actions,
  feedback,
  conflict,
  onCloseConflict,
  onReload,
  motionPaused,
  onMotionPaused,
}: {
  actions: Partial<Record<StateKind, ReactNode>>;
  feedback: Partial<Record<StateKind, string>>;
  conflict: boolean;
  onCloseConflict: () => void;
  onReload: () => void;
  motionPaused: boolean;
  onMotionPaused: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <StateCatalogue
        feedback={feedback}
        renderExample={(kind) => {
          const example = t(($) => $.states.catalog[kind], { returnObjects: true });
          return kind === "limit" ? (
            <PlanLimitState
              capacity={{ key: "active_students", unit: "count", usage: 250, threshold: 250 }}
              planName={t(($) => $.states.planLimit.examplePlan)}
              recovery={t(($) => $.states.planLimit.memberRecovery)}
              headingLevel={3}
            />
          ) : (
            <StateView
              motionPaused={motionPaused}
              kind={kind}
              headingLevel={3}
              compact
              showLoadingHeading={false}
              title={kind === "empty" ? t(($) => $.people.emptyDirectoryTitle) : undefined}
              description={
                kind === "empty"
                  ? t(($) => $.people.emptyDirectoryDescription)
                  : "exampleDescription" in example
                    ? example.exampleDescription
                    : undefined
              }
              actions={
                kind === "loading" ? (
                  <>
                    {actions[kind]}
                    <Button
                      variant="outline-subtle"
                      size="sm"
                      onPress={() => onMotionPaused(!motionPaused)}
                    >
                      <Spinner
                        aria-hidden="true"
                        role="presentation"
                        aria-label={undefined}
                        className="motion-reduce:[animation-duration:6s]"
                      />
                      {motionPaused
                        ? t(($) => $.states.resumeMotion)
                        : t(($) => $.states.pauseMotion)}
                    </Button>
                  </>
                ) : (
                  actions[kind]
                )
              }
              traceId={kind === "error" ? "OP-7F3A-21" : undefined}
              traceLabel={
                kind === "error" ? t(($) => $.states.catalog.error.exampleTrace) : undefined
              }
            />
          );
        }}
      />
      <Dialog
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-[30rem]"
        isOpen={conflict}
        onOpenChange={(open) => {
          if (!open) onCloseConflict();
        }}
      >
        <DialogHeader className="gap-1">
          <DialogTitle className="leading-[1.4] font-semibold">
            {t(($) => $.states.content.conflict.title)}
          </DialogTitle>
          <DialogDescription>{t(($) => $.states.conflictHelp)}</DialogDescription>
        </DialogHeader>
        <dl className="divide-y overflow-hidden rounded-[0.625rem] border text-sm">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-3 py-2.5">
            <dt>{t(($) => $.states.previous)}</dt>
            <dd className="font-semibold tabular-nums">{t(($) => $.states.previousExample)}</dd>
            <dd className="col-span-2 text-[0.8125rem] text-muted-foreground">
              {t(($) => $.states.conflictField)}
            </dd>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-3 py-2.5">
            <dt>{t(($) => $.states.current)}</dt>
            <dd className="font-semibold tabular-nums">{t(($) => $.states.currentExample)}</dd>
            <dd className="col-span-2 text-[0.8125rem] text-muted-foreground">
              {t(($) => $.states.currentConflictField)}
            </dd>
          </div>
        </dl>
        <DialogFooter>
          <Button variant="outline" onPress={onCloseConflict}>
            {t(($) => $.states.cancel)}
          </Button>
          <Button onPress={onReload}>{t(($) => $.states.reload)}</Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
