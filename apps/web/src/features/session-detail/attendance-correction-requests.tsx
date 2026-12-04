import { useId, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { AttendanceCorrectionRequest } from "@ftksaas/api-contracts";
import { Button } from "@ftksaas/ui/components/button";
import { PencilIcon } from "lucide-react";

export function AttendanceCorrectionRequests({
  requests,
  revision,
  instructors,
  onRequest,
  locked = false,
  headingRef,
}: {
  requests: AttendanceCorrectionRequest[];
  revision: number;
  instructors: { id: string; name: string }[];
  onRequest?: () => void;
  locked?: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  if (!requests.length && !onRequest) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 border-t pt-4">
      <h3 ref={headingRef} id={headingId} tabIndex={-1} className="text-sm font-semibold">
        {t(($) => $.sessionDetail.correctionRequests)}
      </h3>
      {requests.length > 0 && (
        <ul className="flex list-disc flex-col gap-3 ps-5">
          {requests.map((row) => (
            <li key={row.id} className="space-y-2 text-sm">
              <p className="font-medium">
                {instructors.find((item) => item.id === row.instructor_id)?.name ??
                  t(($) => $.sessionDetail.requestInstructor)}
                {" · "}
                {t(($) => $.sessionDetail.requestStates[row.state])}
              </p>
              <p className="wrap-anywhere whitespace-pre-wrap">{row.reason}</p>
              {row.closure_revision !== revision && (
                <p className="text-muted-foreground">{t(($) => $.sessionDetail.previousClosure)}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {onRequest && (
        <Button variant="outline" className="self-end" isDisabled={locked} onPress={onRequest}>
          <PencilIcon data-icon="inline-start" />
          {t(($) => $.sessionDetail.openCorrectionRequest)}
        </Button>
      )}
    </section>
  );
}
