import { createElement, useEffect, useRef, useState } from "react";
import { toast } from "@ftksaas/ui/components/sonner";

const NOTICE_MS = 2_600;

/** Ekrandaki bildirim; kapanmaya başlayınca boşalır, çünkü kapanan bildirim güncellenirse kaybolur. */
let current: string | number | undefined;
const forget = () => {
  current = undefined;
};

export function clearCompletionNotice() {
  forget();
  toast.dismiss();
}

/** Uygulamanın tek sonuç bildirimi; yenisi öncekinin yerine geçer. Süre ve görünüm burada belirlenir. */
export function showCompletionNotice(text: string, type: "success" | "info" | "error" = "success") {
  // Yeni anahtar, aynı metnin de yeniden duyurulmasını sağlar.
  current = toast[type](createElement("span", { key: performance.now(), role: "status" }, text), {
    id: current,
    duration: NOTICE_MS,
    onAutoClose: forget,
    onDismiss: forget,
  });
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
