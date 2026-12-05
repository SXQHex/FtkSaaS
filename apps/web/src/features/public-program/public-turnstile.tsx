import { readTurnstileSiteKey } from "../../lib/public-config";
import { useEffect, useRef } from "react";

export type PublicVerification = { state: "failed" } | { state: "verified"; proof: string };
type WidgetAppearance = "always" | "interaction-only";

type Turnstile = {
  render: (
    element: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      appearance: WidgetAppearance;
      size: "compact";
      theme: "auto";
      language: string;
      "response-field": false;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
      "timeout-callback": () => void;
      "unsupported-callback": () => void;
    },
  ) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}
let scriptReady: Promise<Turnstile> | undefined;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptReady) {
    scriptReady = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement("script");
      const failed = () => {
        clearTimeout(timeout);
        script.remove();
        scriptReady = undefined;
        reject(new Error("TURNSTILE_UNAVAILABLE"));
      };
      const timeout = window.setTimeout(failed, 20_000);
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onerror = failed;
      script.onload = () => {
        if (!window.turnstile) {
          failed();
          return;
        }
        clearTimeout(timeout);
        resolve(window.turnstile);
      };
      document.head.append(script);
    });
  }
  return scriptReady;
}

/** Mounts the provider's real widget; it never generates or validates a proof locally. */
export function PublicTurnstile({
  appearance,
  onVerification,
}: {
  appearance: WidgetAppearance;
  onVerification: (verification: PublicVerification) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = container.current;
    const key = readTurnstileSiteKey();
    if (!element || !key) return;
    let active = true;
    let widget: string | undefined;
    let provider: Turnstile | undefined;
    const fail = () => {
      if (active) onVerification({ state: "failed" });
    };
    void loadTurnstile()
      .then((api) => {
        if (!active) return;
        provider = api;
        widget = api.render(element, {
          sitekey: key,
          action: "public_application",
          appearance,
          size: "compact",
          theme: "auto",
          language: "tr",
          "response-field": false,
          callback: (token) => {
            if (active) onVerification({ state: "verified", proof: token });
          },
          "expired-callback": fail,
          "error-callback": fail,
          "timeout-callback": fail,
          "unsupported-callback": fail,
        });
      })
      .catch(fail);
    return () => {
      active = false;
      if (widget !== undefined) provider?.remove(widget);
    };
  }, [appearance, onVerification]);
  return <div ref={container} />;
}
