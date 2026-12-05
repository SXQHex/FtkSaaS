import { useTranslation } from "react-i18next";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from "@ftksaas/ui/components/empty";

export function PublicUnavailableView({ email }: { email?: string }) {
  const { t } = useTranslation();
  return (
    <Empty className="px-0 pt-12 pb-16">
      <EmptyHeader className="w-full max-w-none items-stretch">
        <EmptyTitle className="text-[1.75rem] leading-tight font-semibold tracking-[-0.02em]">
          <h1>{t(($) => $.publicProgram.unavailable)}</h1>
        </EmptyTitle>
        <EmptyDescription className="text-sm/normal wrap-anywhere">
          {email
            ? t(($) => $.publicProgram.unavailableContactHint, { email })
            : t(($) => $.publicProgram.unavailableHint)}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
