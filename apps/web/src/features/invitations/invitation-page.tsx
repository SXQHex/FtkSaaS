import { useEffect, useRef } from "react";
import { useLoaderData, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AuthLayout } from "../auth/auth-layout";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import { Field, FieldLabel, FieldDescription, FieldGroup } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import type { AccountInvitationView, AccountView } from "@ftksaas/api-contracts";
import { inspectInvitation } from "./invitation";
import { InvitationPasswordForm } from "./invitation-password-form";
import { useInvitationAcceptance } from "./use-invitation-acceptance";

export function InvitationPage() {
  const { account, invitation, view } = useLoaderData({ from: "/invite" });
  return (
    <InvitationContent
      key={account?.id ?? "anonymous"}
      account={account}
      invitation={invitation}
      view={view}
    />
  );
}

function InvitationContent({
  account,
  invitation,
  view,
}: {
  account: AccountView | null;
  invitation: ReturnType<typeof inspectInvitation>;
  view: AccountInvitationView | "unavailable" | undefined;
}) {
  const { t } = useTranslation();
  const details = view === "unavailable" ? undefined : view;
  const signedInAs = account?.identity?.email ?? "";
  const otherAddress =
    !!account && !!details && signedInAs.toLowerCase() !== details.email.toLowerCase();
  const {
    busy,
    phase,
    notice,
    unavailable,
    organizations,
    differentAccount,
    authenticate,
    leaveAccount,
    act,
  } = useInvitationAcceptance(account, invitation, otherAddress);
  // A reload can find the invited account signed in before its password was saved.
  const needsPassword =
    details?.account_state === "password_required" && !otherAddress && !invitation?.passwordSet;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus();
  }, []);
  return (
    <AuthLayout>
      <Card
        className="gap-4 overflow-visible border-0 bg-transparent py-0 shadow-none [--card-spacing:0px]"
        aria-busy={busy}
      >
        <CardHeader className="gap-1">
          <CardTitle>
            <h1 ref={title} tabIndex={-1} className="text-balance outline-none">
              {t(($) => $.invitation.title)}
            </h1>
          </CardTitle>
          <CardDescription>
            {details
              ? t(($) => $.invitation.invitedTo, {
                  organization: details.organization_name,
                  center: details.center_name,
                })
              : t(($) => $.invitation.description)}
            {details && details.roles.length > 0 && (
              <span className="block">
                {t(($) => $.invitation.role, {
                  role: details.roles.map((role) => t(($) => $.workspace.roles[role])).join(", "),
                })}
              </span>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {invitation?.conflictingLink && (
            <Alert>
              <AlertDescription>{t(($) => $.invitation.conflictingLink)}</AlertDescription>
            </Alert>
          )}
          {!invitation ? (
            <Alert>
              <AlertDescription>{t(($) => $.invitation.missing)}</AlertDescription>
            </Alert>
          ) : view === "unavailable" && phase === "accept" ? (
            <>
              {!notice && (
                <Alert>
                  <AlertDescription>{t(($) => $.invitation.linkClosed)}</AlertDescription>
                </Alert>
              )}
              {account && <LinkButton href="/account">{t(($) => $.invitation.account)}</LinkButton>}
            </>
          ) : needsPassword ? (
            <>
              <p>{t(($) => $.invitation.passwordDescription)}</p>
              <InvitationPasswordForm email={details.email} />
            </>
          ) : otherAddress ? (
            <>
              <Alert>
                <AlertDescription>
                  {t(($) => $.invitation.otherAddress, {
                    invited: details?.email,
                    current: signedInAs,
                  })}
                </AlertDescription>
              </Alert>
              <Button isDisabled={busy} onPress={() => void leaveAccount()}>
                {t(($) => $.invitation.continueInvited)}
              </Button>
            </>
          ) : !account ? (
            <>
              {details && (
                <p>{t(($) => $.invitation.signinDescription, { email: details.email })}</p>
              )}
              <Button isDisabled={busy} onPress={() => void authenticate()}>
                {t(($) => $.invitation.signin)}
              </Button>
            </>
          ) : (
            <>
              <FieldGroup>
                <Field>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <FieldLabel htmlFor="invite-email">{t(($) => $.invitation.email)}</FieldLabel>
                    <FieldDescription id="invite-email-hint" variant="hint">
                      {t(($) => $.invitation.emailHint)}
                    </FieldDescription>
                  </div>
                  <Input
                    id="invite-email"
                    type="email"
                    value={account.identity?.email ?? ""}
                    readOnly
                    aria-describedby="invite-email-hint"
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="invite-name">{t(($) => $.invitation.name)}</FieldLabel>
                  <Input id="invite-name" value={account.display_name} readOnly />
                </Field>
              </FieldGroup>
              {differentAccount ? (
                <Alert>
                  <AlertDescription>{t(($) => $.invitation.accountChanged)}</AlertDescription>
                </Alert>
              ) : phase === "done" ? (
                <>
                  <Alert role="status">
                    <AlertDescription>{t(($) => $.invitation.accepted)}</AlertDescription>
                  </Alert>
                  {organizations.length > 0 && (
                    <ul className="flex flex-col gap-2">
                      {organizations.map((org, index) => (
                        <li key={index}>
                          {org.name}
                          {org.centers.length > 0 && (
                            <ul>
                              {org.centers.map((center, i) => (
                                <li key={i}>{center}</li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <LinkButton href="/account">{t(($) => $.invitation.account)}</LinkButton>
                </>
              ) : !account.identity?.email_verified_at ? (
                <LinkButton href="/verify-email">{t(($) => $.invitation.verify)}</LinkButton>
              ) : (
                phase !== "final" && (
                  <Button isDisabled={busy} onPress={() => void act()}>
                    {phase === "accept"
                      ? t(($) => $.invitation.accept)
                      : phase === "read"
                        ? t(($) => $.invitation.read)
                        : phase === "replay"
                          ? t(($) => $.invitation.replay)
                          : t(($) => $.invitation.check)}
                  </Button>
                )
              )}
              {phase !== "done" && (
                <Button variant="outline" isDisabled={busy} onPress={() => void authenticate(true)}>
                  {t(($) => $.invitation.switch)}
                </Button>
              )}
            </>
          )}
          {notice && (
            <Alert role="alert">
              <AlertDescription>{notice}</AlertDescription>
            </Alert>
          )}
          {unavailable && (
            <LinkButton href="/invite/expired" variant="outline">
              {t(($) => $.invitation.help)}
            </LinkButton>
          )}
        </CardContent>
        {!account && (
          <CardFooter>
            <LinkButton variant="link" href="/login">
              {t(($) => $.auth.backLogin)}
            </LinkButton>
          </CardFooter>
        )}
      </Card>
    </AuthLayout>
  );
}

export function InvitationErrorPage({ error }: ErrorComponentProps) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <AuthLayout>
      <h1>{t(($) => $.invitation.title)}</h1>
      <Alert>
        <AlertDescription>
          {error instanceof Error && error.message === "INVITE_STORAGE_INVALID"
            ? t(($) => $.invitation.storageError)
            : t(($) => $.invitation.loadError)}
        </AlertDescription>
      </Alert>
      <Button onPress={() => void router.invalidate()}>{t(($) => $.invitation.retry)}</Button>
    </AuthLayout>
  );
}
