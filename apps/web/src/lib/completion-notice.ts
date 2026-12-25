import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const NOTICE_MS = 2_600;

let notice: { text: string } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function publish(next: typeof notice) {
  notice = next;
  for (const listener of listeners) listener();
}

export function clearCompletionNotice() {
  clearTimeout(timer);
  if (notice) publish(undefined);
}

/** Uygulamanın tek sonuç bildirimi; yenisi öncekinin yerine geçer ve süreyi baştan başlatır. */
export function showCompletionNotice(text: string) {
  clearTimeout(timer);
  publish({ text });
  timer = setTimeout(clearCompletionNotice, NOTICE_MS);
}

export function useCompletionNotice() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => notice,
  );
}

/**
 * Panel işinin ortak bitişi. `message`, sonuç sunucudan doğrulanınca verilir;
 * bildirim bir kez gösterilir ve varsa panel kapanır. Kapanış bir sonraki çizimde
 * çağrılır; böylece sayfa, işlem kilidinin kalktığını görmüş olur.
 */
export function useCompletion(message: string | undefined, onClose?: () => void) {
  const close = useRef(onClose);
  const announced = useRef(false);
  const [closing, setClosing] = useState(0);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!message) {
      announced.current = false;
      return;
    }
    if (announced.current) return;
    announced.current = true;
    showCompletionNotice(message);
    setClosing((count) => count + 1);
  }, [message]);
  useEffect(() => {
    if (closing) close.current?.();
  }, [closing]);
}
