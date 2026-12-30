import type { ReactNode } from "react";

export interface DocumentFact {
  id: string;
  title: ReactNode;
  value: ReactNode;
  hint?: string;
  detail?: ReactNode;
}

/** Çekmecedeki çerçeveli liste: sürüm geçmişinde başlık, yayın etkisinde değer kalın yazılır. */
export function DocumentFactList({
  label,
  rows,
  strong,
}: {
  label: string;
  rows: DocumentFact[];
  strong: "title" | "value";
}) {
  return (
    <ul aria-label={label} className="mt-2 rounded-[0.625rem] border">
      {rows.map((row) => (
        <li key={row.id} className="grid gap-0.5 border-t px-3 py-2.5 first:border-t-0">
          <span className="flex justify-between gap-3">
            {strong === "title" ? (
              <>
                <b className="font-bold wrap-anywhere">{row.title}</b>
                <span className="shrink-0 text-muted-foreground tabular-nums">{row.value}</span>
              </>
            ) : (
              <>
                <span>{row.title}</span>
                <b className="shrink-0 font-bold tabular-nums">{row.value}</b>
              </>
            )}
          </span>
          {row.hint && (
            <span
              className={
                strong === "title"
                  ? "text-xs leading-normal text-muted-foreground"
                  : "text-[0.8125rem] leading-normal text-muted-foreground"
              }
            >
              {row.hint}
            </span>
          )}
          {row.detail}
        </li>
      ))}
    </ul>
  );
}
