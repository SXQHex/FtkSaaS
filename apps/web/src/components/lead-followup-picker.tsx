import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import { Field, FieldGroup, FieldLabel } from "@ftksaas/ui/components/field";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@ftksaas/ui/components/sheet";

export function LeadFollowupCandidatePicker({
  candidates,
  pending,
  failed,
  onSelect,
  onClose,
  onRetry,
  onMore,
}: {
  candidates: { id: string; name: string }[];
  pending: boolean;
  failed: boolean;
  onSelect: (id: string) => void;
  onClose: () => void;
  onRetry: () => void;
  onMore?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Sheet isOpen onOpenChange={(open) => !open && onClose()}>
      <SheetHeader>
        <SheetTitle>{t(($) => $.leads.addFollowup)}</SheetTitle>
        <SheetDescription>{t(($) => $.leads.addFollowupHint)}</SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-5">
        {failed ? (
          <Alert variant="destructive">
            <AlertDescription>
              {t(($) => $.leads.readFailed)}
              <Button variant="outline" size="sm" onPress={onRetry} isDisabled={pending}>
                {t(($) => $.auth.retry)}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="lead-new-followup-candidate">
                {t(($) => $.leads.candidate)}
              </FieldLabel>
              <NativeSelect
                id="lead-new-followup-candidate"
                value=""
                disabled={pending || !candidates.length}
                onChange={(event) => onSelect(event.currentTarget.value)}
              >
                <NativeSelectOption value="">
                  {pending ? t(($) => $.leads.loading) : t(($) => $.leads.choose)}
                </NativeSelectOption>
                {candidates.map((person) => (
                  <NativeSelectOption key={person.id} value={person.id}>
                    {person.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            {!pending && !candidates.length && <p>{t(($) => $.leads.noOpenCandidates)}</p>}
          </FieldGroup>
        )}
        {onMore && (
          <Button
            className="self-start"
            variant="outline"
            size="sm"
            isDisabled={pending}
            onPress={onMore}
          >
            {t(($) => $.people.next)}
          </Button>
        )}
      </div>
      <SheetFooter>
        <Button variant="outline" onPress={onClose}>
          {t(($) => $.leads.close)}
        </Button>
      </SheetFooter>
    </Sheet>
  );
}
