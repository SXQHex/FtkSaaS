import { useEffect, useEffectEvent, useState } from "react";

export function remainingTime(milliseconds: number) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const hours = Math.floor(seconds / 3600);
  return [...(hours ? [hours] : []), Math.floor((seconds % 3600) / 60), seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

/** Bitişe kalan süre. Süre dolunca `onEnd` bir kez çağrılır; geçerliliğe kaynak karar verir. */
export function useRemaining(until: string, onEnd?: () => void) {
  const end = Date.parse(until);
  const [now, setNow] = useState(() => Date.now());
  const ended = now >= end;
  const finish = useEffectEvent(() => onEnd?.());
  useEffect(() => {
    if (ended) {
      finish();
      return;
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [ended]);
  return { ended, text: remainingTime(end - now) };
}
