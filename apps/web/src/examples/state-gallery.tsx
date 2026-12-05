import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { Card } from "@ftksaas/ui/components/card";
import { StateGalleryView } from "../features/states/state-gallery-view";
import { StateView, StateBanner, type StateKind } from "../features/states/state-view";
import { stateKinds } from "../features/states/state-kinds";

export default function StateGallery() {
  const { t } = useTranslation();
  const main = useRef<HTMLElement>(null);
  const previousExample = useRef<StateKind>(undefined);
  const [motionPaused, setMotionPaused] = useState(false);
  const [conflict, setConflict] = useState(false),
    [banner, setBanner] = useState<"offline" | "readOnly">(),
    [selected, setSelected] = useState<StateKind>(),
    [feedback, setFeedback] = useState<Partial<Record<StateKind, string>>>({});
  useEffect(() => {
    if (selected) {
      main.current?.querySelector<HTMLElement>("h1")?.focus();
      return;
    }
    if (previousExample.current) {
      main.current
        ?.querySelector<HTMLElement>(`[data-state-example="${previousExample.current}"] button`)
        ?.focus();
      previousExample.current = undefined;
    }
  }, [selected]);
  const labels = {
    loading: "reloadExample",
    noResults: "clear",
    error: "retry",
    offline: "showOfflineBanner",
    conflict: "openConflict",
    forbidden: "openExample",
    readOnly: "showBanner",
    notFound: "openExample",
    expired: "refreshPreview",
    received: "checkResult",
  } as const;
  const confirm = (kind: StateKind) =>
    setFeedback((value) => ({ ...value, [kind]: t(($) => $.states.exampleFeedback) }));
  const actions = Object.fromEntries(
    stateKinds
      .filter((kind) => kind !== "limit")
      .map((kind) => [
        kind,
        <Button
          key={kind}
          variant={kind === "empty" ? "default" : "outline-subtle"}
          size="sm"
          onPress={() => {
            if (kind === "conflict") setConflict(true);
            else if (kind === "offline" || kind === "readOnly") setBanner(kind);
            else if (kind === "forbidden" || kind === "notFound") {
              previousExample.current = kind;
              setSelected(kind);
            } else confirm(kind);
          }}
        >
          {kind === "empty" ? t(($) => $.people.invite) : t(($) => $.states[labels[kind]])}
        </Button>,
      ]),
  );
  return (
    <main ref={main}>
      {banner && <StateBanner kind={banner} />}{" "}
      {selected ? (
        <div className="w-full max-w-[74rem] px-4 pt-5 pb-12 min-[901px]:px-8 [&_h1]:outline-none">
          <p className="mb-4 text-sm text-muted-foreground">{t(($) => $.states.exampleOnly)}</p>
          <Card className="py-0">
            <StateView
              kind={selected}
              headingLevel={1}
              actions={
                <Button onPress={() => setSelected(undefined)}>
                  {t(($) => $.states.closeExample)}
                </Button>
              }
            />
          </Card>
        </div>
      ) : (
        <StateGalleryView
          motionPaused={motionPaused}
          onMotionPaused={setMotionPaused}
          actions={actions}
          feedback={feedback}
          conflict={conflict}
          onCloseConflict={() => setConflict(false)}
          onReload={() => {
            setConflict(false);
            confirm("conflict");
          }}
        />
      )}
    </main>
  );
}
