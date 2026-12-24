import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PendingButton } from "../../components/completion-notice";
import { removeTotpFactor } from "./security";
import { Button } from "@ftksaas/ui/components/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@ftksaas/ui/components/dialog";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";

export function TotpRemove({
  factorId,
  name,
  onRemoved,
}: {
  factorId: string;
  name: string;
  onRemoved: (done: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function remove() {
    setPending(true);
    setFailed(false);
    try {
      await removeTotpFactor(factorId);
      setOpen(false);
      await onRemoved(true);
    } catch {
      setFailed(true);
      await onRemoved(false);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onPress={() => {
          setFailed(false);
          setOpen(true);
        }}
      >
        {t(($) => $.security.remove)}
      </Button>
      <Dialog
        isOpen={open}
        onOpenChange={setOpen}
        isDismissable={!pending}
        isKeyboardDismissDisabled={pending}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>{t(($) => $.security.removeTitle)}</DialogTitle>
          <DialogDescription>{t(($) => $.security.removeDescription, { name })}</DialogDescription>
        </DialogHeader>
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{t(($) => $.security.removeError)}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" isDisabled={pending} onPress={() => setOpen(false)}>
            {t(($) => $.security.cancel)}
          </Button>
          <PendingButton
            pending={pending}
            variant="destructive"
            onPress={() => {
              void remove();
            }}
          >
            {t(($) => $.security.removeConfirm)}
          </PendingButton>
        </DialogFooter>
      </Dialog>
    </>
  );
}
