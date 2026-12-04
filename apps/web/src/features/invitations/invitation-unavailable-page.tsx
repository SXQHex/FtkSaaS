import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AuthLayout } from "../auth/auth-layout";
import { LinkButton } from "@ftksaas/ui/components/button";

export function InvitationUnavailablePage() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <AuthLayout>
      <section className="grid gap-4" aria-labelledby="invitation-unavailable-title">
        <div>
          <h1
            id="invitation-unavailable-title"
            ref={heading}
            tabIndex={-1}
            className="outline-none"
          >
            {t(($) => $.invitation.unavailableTitle)}
          </h1>
          <p className="mt-1 text-muted-foreground">
            {t(($) => $.invitation.unavailableDescription)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/invite">{t(($) => $.invitation.checkAccount)}</LinkButton>
          <LinkButton href="/login" variant="outline">
            {t(($) => $.auth.backLogin)}
          </LinkButton>
        </div>
      </section>
    </AuthLayout>
  );
}
