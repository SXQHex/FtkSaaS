import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "react-aria-components";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@ftksaas/ui/components/alert-dialog";
import { FactList, type ScheduleFact } from "./schedule-session-sheet";

export function ScheduleEndSeriesDialog({
  open,
  effects,
  members,
  onClose,
  onConfirm,
}: {
  open: boolean;
  effects: ScheduleFact[];
  /** Opens under the reservation totals. */
  members: ReactNode;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const reservations = t(($) => $.schedule.impact.reservations);
  return (
    <AlertDialog
      isOpen={open}
      overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <AlertDialogHeader>
        <AlertDialogTitle>{t(($) => $.schedule.endSeriesTitle)}</AlertDialogTitle>
      </AlertDialogHeader>
      <Text slot="description" elementType="div">
        <FactList
          facts={effects.map((fact) =>
            fact.label === reservations ? { ...fact, more: members } : fact,
          )}
        />
      </Text>
      <AlertDialogFooter>
        <AlertDialogCancel autoFocus>{t(($) => $.people.cancel)}</AlertDialogCancel>
        {/* Closing resets the preview, so confirming must not go through the close slot. */}
        <AlertDialogAction slot={null} variant="destructive" onPress={onConfirm}>
          {t(($) => $.schedule.endSeriesConfirm)}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialog>
  );
}
