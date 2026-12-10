import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@ftksaas/ui/components/card";
import { stateKinds } from "./state-kinds";
import { StateView, type StateKind } from "./state-view";
import { cn } from "@ftksaas/ui/lib/utils";

export function StateCatalogue({
  navigation,
  renderExample,
  feedback,
  pageGutter = true,
}: {
  navigation?: ReactNode;
  renderExample?: (kind: (typeof stateKinds)[number]) => ReactNode;
  feedback?: Partial<Record<StateKind, string>>;
  pageGutter?: boolean;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const preview = renderExample !== undefined;
  useEffect(() => {
    if (!preview) heading.current?.focus();
  }, [preview]);

  return (
    <div
      className={
        cn("flex w-full max-w-296 min-w-0 flex-col gap-4", pageGutter && "px-4 pt-5 pb-12") +
        " min-[901px]:px-8"
      }
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1
            ref={heading}
            tabIndex={preview ? undefined : -1}
            className="text-2xl leading-tight font-semibold tracking-tight"
          >
            {t(($) => $.states.galleryTitle)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.states.galleryDescription)}
          </p>
        </div>
        {navigation}
      </header>
      {preview ? (
        <p role="note" className="sr-only">
          {t(($) => $.states.exampleOnly)}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t(($) => $.states.guideScope)}</p>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-4 min-[901px]:grid-cols-2">
        {stateKinds.map((kind) => {
          const example = t(($) => $.states.catalog[kind], { returnObjects: true });
          return (
            <Card
              key={kind}
              className="min-w-0 gap-0 rounded-[0.75rem] pb-0"
              data-state-example={kind}
            >
              <CardHeader>
                <CardTitle>
                  <h2 className="leading-[1.4]">{example.title}</h2>
                </CardTitle>
                <CardDescription>
                  <p className="leading-normal">{example.description}</p>
                </CardDescription>
              </CardHeader>
              <CardContent className="min-w-0 px-0">
                {renderExample ? (
                  renderExample(kind)
                ) : (
                  <StateView
                    kind={kind}
                    headingLevel={3}
                    compact
                    showLoadingHeading={false}
                    motionPaused
                    announce={false}
                    title={kind === "empty" ? t(($) => $.people.emptyDirectoryTitle) : undefined}
                    description={
                      kind === "empty" ? t(($) => $.people.emptyDirectoryDescription) : undefined
                    }
                  />
                )}
              </CardContent>
              {feedback?.[kind] && (
                <CardFooter>
                  <p role="status" className="text-sm wrap-anywhere">
                    {feedback[kind]}
                  </p>
                </CardFooter>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
