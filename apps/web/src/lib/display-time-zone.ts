import { createContext, useCallback, useContext } from "react";
import { createDisplayDateTimeFormat } from "./display-date-time";

export const DisplayTimeZone = createContext<string | undefined>(undefined);

export function useDisplayTimeZone() {
  return useContext(DisplayTimeZone);
}

export function useDisplayDateTimeFormat() {
  const timeZone = useDisplayTimeZone();
  return useCallback<typeof createDisplayDateTimeFormat>(
    (options, locales) =>
      createDisplayDateTimeFormat({ ...options, timeZone: timeZone ?? options.timeZone }, locales),
    [timeZone],
  );
}
