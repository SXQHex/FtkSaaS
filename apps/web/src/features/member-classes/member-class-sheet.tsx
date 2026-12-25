import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "lucide-react";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from "@ftksaas/ui/components/sheet";
import { PendingButton } from "../../components/completion-notice";
export function MemberClassSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  action,
  locked = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
  locked?: boolean;
  action?: { label: string; pending: boolean; disabled: boolean; onPress: () => void };
}) {
  const { t } = useTranslation();
  return (
    <Sheet
      isOpen={open}
      onOpenChange={(value) => {
        if (!locked) onOpenChange(value);
      }}
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
    >
      <SheetHeader className="pr-16">
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription>{description}</SheetDescription>
      </SheetHeader>
      <SheetClose
        aria-label={t(($) => $.memberClasses.closeSheet)}
        className="absolute top-4 right-4"
        variant="ghost"
        size="icon-sm"
        isDisabled={locked}
      >
        <XIcon aria-hidden="true" />
      </SheetClose>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
      <SheetFooter className="flex-wrap">
        <SheetClose isDisabled={locked}>{t(($) => $.memberClasses.cancel)}</SheetClose>
        {action && (
          <PendingButton
            pending={action.pending}
            isDisabled={action.disabled}
            onPress={action.onPress}
          >
            {action.label}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
