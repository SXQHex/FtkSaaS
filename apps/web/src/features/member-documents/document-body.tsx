import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@ftksaas/ui/components/button";
import { FieldGroup } from "@ftksaas/ui/components/field";
import type { DocumentBodyContent } from "./member-documents";

/** Metin yerinde okunur, PDF yeni sekmede açılır. */
export function DocumentBody({ body, hint }: { body: DocumentBodyContent; hint?: string }) {
  const { t } = useTranslation();
  const urls = useRef<string[]>([]);
  useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
      urls.current = [];
    },
    [],
  );
  if ("text" in body)
    return (
      <p lang={body.language} className="whitespace-pre-wrap wrap-anywhere">
        {body.text}
      </p>
    );
  return (
    <FieldGroup>
      {hint && <p>{hint}</p>}
      <Button
        variant="outline"
        onPress={() => {
          const url = URL.createObjectURL(new Blob([body.pdf], { type: "application/pdf" }));
          urls.current.push(url);
          window.open(url, "_blank", "noopener,noreferrer");
        }}
      >
        {t(($) => $.memberDocuments.pdf)}
      </Button>
    </FieldGroup>
  );
}
