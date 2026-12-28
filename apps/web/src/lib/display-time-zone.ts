import { createContext, useCallback, useContext } from "react";
import { createDisplayDateTimeFormat } from "./display-date-time";

// null means an authenticated account's preference is still loading.
export const DisplayTimeZone = createContext<string | null | undefined>(undefined);

export function useDisplayTimeZone() {
  return useContext(DisplayTimeZone) ?? undefined;
}

export function useReadyDisplayTimeZone(fallback?: string) {
  const timeZone = useContext(DisplayTimeZone);
  return timeZone === null ? undefined : (timeZone ?? fallback);
}

export function useDisplayDateTimeFormat() {
  const timeZone = useDisplayTimeZone();
  return useCallback<typeof createDisplayDateTimeFormat>(
    (options, locales) =>
      createDisplayDateTimeFormat({ ...options, timeZone: timeZone ?? options.timeZone }, locales),
    [timeZone],
  );
}
