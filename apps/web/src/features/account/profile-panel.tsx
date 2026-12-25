import { CheckIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { revalidateLogic, useForm, useStore } from "@tanstack/react-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";
import { readProfile, saveProfile, profileChange, type ProfileSnapshot } from "./profile";
import { EmailChange } from "./email-change";
import { ProfilePhotoRow } from "./profile-photo-row";
import type { PhotoDraft } from "./profile-photo";
import { BackendError } from "../../lib/backend";
import { useCompletion } from "../../lib/completion-notice";
import { PendingButton } from "../../components/completion-notice";
import { invalidateAccountProjections, verifiedAccountForId } from "../auth/account-query";
import {
  capturePrivateReadback,
  invalidateCachedFamilies,
  readIntoCurrentQuery,
} from "../../lib/cache-invalidation";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldError,
  FieldDescription,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Button } from "@ftksaas/ui/components/button";
import { Badge } from "@ftksaas/ui/components/badge";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Skeleton } from "@ftksaas/ui/components/skeleton";

export function ProfilePanel({
  accountId,
  variant = "account",
  disabled,
  onLockChange,
}: {
  accountId: string;
  variant?: "account" | "member";
  disabled?: boolean;
  onLockChange?: (locked: boolean) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const queries = useQueryClient();
  const family = ["account-profile", accountId] as const;
  const queryKey = [...family, variant] as const;
  const includePlatformScope = variant === "account";
  const verifiedAccount = () => verifiedAccountForId(queries, accountId, includePlatformScope);
  const profile = useQuery({
    queryKey,
    queryFn: ({ signal }) => readProfile(accountId, verifiedAccount, signal),
  });
  async function refresh() {
    const assertCurrent = capturePrivateReadback(queries);
    await invalidateCachedFamilies(queries, [family]);
    assertCurrent();
    await invalidateAccountProjections(queries);
    assertCurrent();
    // The invalidated account is verified natively and shared with the router.
    const result = await readIntoCurrentQuery(queries, queryKey, () =>
      readProfile(accountId, verifiedAccount),
    );
    await router.invalidate();
    assertCurrent();
    return result;
  }
  if (profile.isPending) return <Skeleton className="h-80 w-full" />;
  if (!profile.data)
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {t(($) => $.profile.readError)}{" "}
          <Button
            variant="outline"
            size="sm"
            onPress={() => {
              void profile.refetch();
            }}
          >
            {t(($) => $.auth.retry)}
          </Button>
        </AlertDescription>
      </Alert>
    );
  return (
    <ProfileForm
      key={accountId}
      latest={profile.data}
      variant={variant}
      disabled={disabled}
      onLockChange={onLockChange}
      backgroundError={profile.isError}
      onRefresh={refresh}
    />
  );
}

type Notice = "clean" | "saved" | "unknown" | "conflict" | "saved-unread";
export function ProfileForm({
  latest,
  onRefresh,
  backgroundError = false,
  variant = "account",
  disabled = false,
  onLockChange,
}: {
  latest: ProfileSnapshot;
  variant?: "account" | "member";
  disabled?: boolean;
  onLockChange?: (locked: boolean) => void;
  backgroundError?: boolean;
  onRefresh: () => Promise<ProfileSnapshot>;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const formElement = useRef<HTMLFormElement>(null);
  const [base, setBase] = useState(latest);
  const [notice, setNotice] = useState<Notice>("clean");
  const [reading, setReading] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const [photoDraft, setPhotoDraft] = useState<PhotoDraft>(undefined);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [writeKnown, setWriteKnown] = useState(false);
  const intent = useRef<{ signature: string; key: string } | undefined>(undefined);
  async function refresh(reset: boolean) {
    setReading(true);
    setReadFailed(false);
    try {
      const next = await onRefresh();
      if (reset) {
        setBase(next);
        setPhotoDraft(undefined);
        intent.current = undefined;
        setWriteKnown(false);
      }
      return next;
    } catch {
      setReadFailed(true);
      return undefined;
    } finally {
      setReading(false);
    }
  }
  const form = useForm({
    defaultValues: base.values,
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    onSubmitInvalid:
      variant === "member"
        ? () => {
            requestAnimationFrame(() =>
              formElement.current
                ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
                ?.focus(),
            );
          }
        : undefined,
    onSubmit: async ({ value }) => {
      if (disabled || writeKnown || preparingPhoto) return;
      const photo = photoDraft === null ? null : photoDraft?.upload;
      const change = profileChange(value, variant, photo);
      setNotice("clean");
      const signature = JSON.stringify({
        version: base.version,
        change,
      });
      if (intent.current?.signature !== signature) intent.current = { signature, key: uuidv7() };
      try {
        await saveProfile(base.account.id, change, base.version, intent.current.key);
        setWriteKnown(true);
      } catch (error) {
        setNotice(
          error instanceof BackendError && error.code === "VERSION_CONFLICT"
            ? "conflict"
            : "unknown",
        );
        await refresh(false);
        return;
      }
      setNotice((await refresh(true)) ? "saved" : "saved-unread");
    },
  });
  useCompletion(notice === "saved" ? t(($) => $.profile.saved) : undefined);
  const submitting = useStore(form.store, (state) => state.isSubmitting);
  const textDirty = useStore(form.store, (state) => state.isDirty);
  if (
    latest.version > base.version &&
    !textDirty &&
    photoDraft === undefined &&
    !submitting &&
    !reading &&
    !preparingPhoto &&
    !writeKnown &&
    (notice === "clean" || notice === "saved")
  ) {
    setBase(latest);
    setNotice("clean");
  }
  useEffect(() => {
    form.reset(base.values);
  }, [base.values, form]);
  const locked =
    submitting ||
    reading ||
    preparingPhoto ||
    writeKnown ||
    notice === "unknown" ||
    notice === "saved-unread";
  useEffect(() => {
    onLockChange?.(locked);
    return () => onLockChange?.(false);
  }, [locked, onLockChange]);
  const optionalName = z.string().refine(
    (value) => Array.from(value.trim()).length <= 100,
    t(($) => $.profile.nameLength),
  );
  const fields = [
    {
      name: "givenName",
      label: t(($) => $.profile.givenName),
      autocomplete: "given-name",
      validator: optionalName,
    },
    {
      name: "familyName",
      label: t(($) => $.profile.familyName),
      autocomplete: "family-name",
      validator: optionalName,
    },
    {
      name: "displayName",
      label: t(($) => $.auth.displayName),
      autocomplete: "nickname",
      validator: z
        .string()
        .trim()
        .min(
          1,
          t(($) => $.profile.displayRequired),
        ),
    },
    {
      name: "phone",
      label: t(($) => $.profile.contactPhone),
      autocomplete: "tel",
      validator: z
        .string()
        .trim()
        .refine(
          (value) => !value || /^\+[1-9][0-9]{7,14}$/.test(value),
          t(($) => $.profile.phoneInvalid),
        ),
    },
  ] as const;
  const stale = latest.version > base.version;
  const identity = (latest.version >= base.version ? latest : base).account.identity;
  return (
    <form
      ref={formElement}
      aria-labelledby={titleId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>
            <h2 id={titleId}>
              {t(($) => (variant === "member" ? $.memberAccount.profileTitle : $.security.profile))}
            </h2>
          </CardTitle>
          <CardDescription>
            {t(($) =>
              variant === "member" ? $.memberAccount.profileDescription : $.profile.description,
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="pb-0.5">
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(submitting) => (
              <>
                {variant === "account" && (
                  <ProfilePhotoRow
                    accountId={base.account.id}
                    asset={base.photo}
                    name={base.values.displayName}
                    draft={photoDraft}
                    onChange={(draft) => {
                      setPhotoDraft(draft);
                    }}
                    disabled={disabled || submitting || reading || writeKnown || preparingPhoto}
                    onBusy={setPreparingPhoto}
                  />
                )}
                <FieldGroup
                  className={
                    variant === "member"
                      ? "grid gap-x-4 gap-y-4 min-[360px]:grid-cols-2"
                      : "grid gap-x-4 gap-y-3 min-[901px]:grid-cols-3"
                  }
                >
                  {fields
                    .filter(
                      (descriptor) =>
                        variant === "account" ||
                        descriptor.name === "displayName" ||
                        descriptor.name === "phone",
                    )
                    .map((descriptor) => (
                      <form.Field
                        key={descriptor.name}
                        name={descriptor.name}
                        validators={{ onDynamic: descriptor.validator }}
                      >
                        {(field) => (
                          <Field
                            className={
                              variant === "member"
                                ? "gap-1 pb-1 has-[>[data-slot=field-error]]:pb-0"
                                : "gap-1"
                            }
                            data-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                          >
                            <FieldLabel
                              className="w-full flex-wrap items-center"
                              htmlFor={`profile-${descriptor.name}`}
                            >
                              {descriptor.label}
                              {descriptor.name === "phone" && (
                                <Badge variant="hint" className="ml-auto">
                                  {t(($) => $.profile.unverified)}
                                </Badge>
                              )}
                            </FieldLabel>
                            <Input
                              id={`profile-${descriptor.name}`}
                              name={descriptor.name}
                              type={descriptor.name === "phone" ? "tel" : "text"}
                              autoComplete={descriptor.autocomplete}
                              value={field.state.value}
                              onChange={(event) => {
                                field.handleChange(event.target.value);
                              }}
                              onBlur={field.handleBlur}
                              disabled={
                                disabled || submitting || reading || writeKnown || preparingPhoto
                              }
                              aria-invalid={field.state.meta.isTouched && !field.state.meta.isValid}
                              aria-describedby={
                                field.state.meta.errors.length
                                  ? `profile-${descriptor.name}-error`
                                  : undefined
                              }
                            />
                            <FieldError
                              id={`profile-${descriptor.name}-error`}
                              className={
                                variant === "member" ? "text-[0.8125rem]/normal" : undefined
                              }
                              errors={field.state.meta.isTouched ? field.state.meta.errors : []}
                            />
                          </Field>
                        )}
                      </form.Field>
                    ))}
                  {identity && (
                    <Field
                      className={
                        variant === "member"
                          ? "gap-1 pb-1 min-[360px]:col-span-2"
                          : "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 pb-1 min-[901px]:col-span-2"
                      }
                    >
                      <FieldLabel className="w-full flex-wrap items-center" htmlFor="profile-email">
                        {t(($) => $.auth.email)}
                        {identity.email && identity.email_verified_at && (
                          <Badge variant="success" className="ml-auto">
                            <CheckIcon data-icon="inline-start" />
                            {t(($) => $.profile.verified)}
                          </Badge>
                        )}
                      </FieldLabel>
                      <Input
                        id="profile-email"
                        type="email"
                        readOnly
                        className={variant === "account" ? "col-span-2 row-start-2" : undefined}
                        value={identity.email ?? ""}
                      />
                      <EmailChange
                        compact={variant === "account"}
                        disabled={disabled || submitting || reading || writeKnown || preparingPhoto}
                        onRefresh={async () => (await refresh(false))?.account.identity}
                      />
                      {identity.pending_email && (
                        <FieldDescription
                          className={variant === "account" ? "col-span-2" : undefined}
                        >
                          {t(($) => $.profile.pendingEmail, { value: identity.pending_email })}
                        </FieldDescription>
                      )}
                    </Field>
                  )}
                  {variant === "account" &&
                    identity &&
                    (identity.phone || identity.pending_phone) && (
                      <Field className="gap-1">
                        <FieldLabel
                          className="w-full flex-wrap items-center"
                          htmlFor="profile-native-phone"
                        >
                          {t(($) => $.profile.accountPhone)}
                        </FieldLabel>
                        <Input
                          id="profile-native-phone"
                          type="tel"
                          readOnly
                          value={identity.phone ?? ""}
                        />
                        {identity.pending_phone && (
                          <FieldDescription>
                            {t(($) => $.profile.pendingPhone, { value: identity.pending_phone })}
                          </FieldDescription>
                        )}
                      </Field>
                    )}
                </FieldGroup>
              </>
            )}
          </form.Subscribe>
          <form.Subscribe selector={(state) => state.isSubmitting}>
            {(submitting) => (
              <>
                {(stale || notice === "conflict") && (
                  <Alert>
                    <AlertDescription>
                      {t(($) => $.profile.conflict)}{" "}
                      <Button
                        variant="outline"
                        size="sm"
                        isDisabled={reading || preparingPhoto || submitting}
                        onPress={() => {
                          void refresh(true).then((ok) => {
                            if (ok) setNotice("clean");
                          });
                        }}
                      >
                        {t(($) => $.profile.loadCurrent)}
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                {notice === "unknown" && (
                  <Alert variant="destructive">
                    <AlertDescription>{t(($) => $.profile.writeUnknown)}</AlertDescription>
                  </Alert>
                )}
                {(readFailed || backgroundError || notice === "saved-unread") && (
                  <Alert variant="destructive">
                    <AlertDescription>
                      {writeKnown
                        ? t(($) => $.profile.savedReadError)
                        : t(($) => $.profile.readError)}{" "}
                      <Button
                        variant="outline"
                        size="sm"
                        isDisabled={reading || preparingPhoto || submitting}
                        onPress={() => {
                          const reset = writeKnown;
                          void refresh(reset).then((ok) => {
                            if (ok && reset) setNotice("saved");
                          });
                        }}
                      >
                        {t(($) => $.auth.retry)}
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
              </>
            )}
          </form.Subscribe>
        </CardContent>
        <CardFooter
          className={
            variant === "member"
              ? "flex-wrap justify-between gap-x-3 gap-y-2 pt-2.5!"
              : "flex-wrap justify-between gap-x-3 gap-y-2 pt-3!"
          }
        >
          <form.Subscribe
            selector={(state) => ({ dirty: state.isDirty, pending: state.isSubmitting })}
          >
            {({ dirty: textDirty, pending }) => {
              const dirty = textDirty || photoDraft !== undefined;
              return (
                <>
                  <span role="status" className="text-[0.8125rem] text-muted-foreground">
                    {notice === "clean" || notice === "saved"
                      ? dirty
                        ? t(($) => $.profile.unsaved)
                        : t(($) => $.profile.unchanged)
                      : ""}
                  </span>
                  <div className="flex max-w-full flex-wrap gap-2">
                    <Button
                      variant="outline"
                      className={variant === "member" ? "h-10" : undefined}
                      isDisabled={
                        disabled || pending || reading || writeKnown || preparingPhoto || !dirty
                      }
                      onPress={() => {
                        form.reset(base.values);
                        setPhotoDraft(undefined);
                        if (notice !== "conflict") setNotice("clean");
                      }}
                    >
                      {t(($) => $.security.cancel)}
                    </Button>
                    <PendingButton
                      pending={pending}
                      type="submit"
                      className={variant === "member" ? "h-10" : undefined}
                      isDisabled={
                        disabled ||
                        preparingPhoto ||
                        reading ||
                        writeKnown ||
                        !dirty ||
                        notice === "conflict" ||
                        (stale && notice !== "unknown")
                      }
                    >
                      {t(($) => $.profile.save)}
                    </PendingButton>
                  </div>
                </>
              );
            }}
          </form.Subscribe>
        </CardFooter>
      </Card>
    </form>
  );
}
