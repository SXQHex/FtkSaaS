import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, XIcon } from "lucide-react";
import {
  Card,
  CardHeader,
  CardContent,
  CardFooter,
  CardDescription,
} from "@ftksaas/ui/components/card";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Badge } from "@ftksaas/ui/components/badge";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Button } from "@ftksaas/ui/components/button";
import { PendingButton } from "../../components/completion-notice";
import { Empty, EmptyDescription } from "@ftksaas/ui/components/empty";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@ftksaas/ui/components/sheet";
import {
  ItemGroup,
  Item,
  ItemContent,
  ItemTitle,
  ItemDescription,
} from "@ftksaas/ui/components/item";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldError,
  FieldDescription,
} from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { Textarea } from "@ftksaas/ui/components/textarea";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { MemberReadSkeleton } from "../member/member-read-skeleton";
import type { RequestState } from "@ftksaas/api-contracts";
export type RequestFilter = "pending" | "alternative_offered" | "resolved" | "all";
export interface RequestRow {
  id: string;
  name: string;
  initials: string;
  rights: string;
  requested: string;
  interval: string;
  instructor: string;
  created: string;
  state: RequestState;
  alternativeAccepted: boolean;
}

function RequestStatus({
  state,
  alternativeAccepted,
}: {
  state: RequestState;
  alternativeAccepted?: boolean;
}) {
  const { t } = useTranslation();
  const variant =
    state === "pending"
      ? "outline"
      : state === "approved"
        ? "success"
        : state === "rejected"
          ? "destructive-outline"
          : "secondary";
  return (
    <Badge variant={variant} className={state === "pending" ? "text-muted-foreground" : undefined}>
      {state === "approved" && <CheckIcon aria-hidden data-icon="inline-start" />}
      {t(($) =>
        alternativeAccepted
          ? $.lessonRequests.alternativeAccepted
          : $.lessonRequests.statusLabels[state],
      )}
    </Badge>
  );
}

export function LessonRequestsView({
  filter,
  onFilter,
  filtersAvailable,
  counts,
  rows,
  loading,
  onOpen,
  notice,
  pagination,
  locked = false,
}: {
  filter: RequestFilter;
  onFilter: (filter: RequestFilter) => void;
  filtersAvailable: boolean;
  counts: {
    pending: string | null;
    alternative_offered: string | null;
    approved: string | null;
    rejected: string | null;
  };
  rows: RequestRow[] | null;
  loading: boolean;
  onOpen: (id: string) => void;
  notice?: ReactNode;
  pagination?: ReactNode;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex w-full min-w-0 max-w-304 flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-tight font-semibold tracking-[-.02em]">
            {t(($) => $.lessonRequests.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.lessonRequests.description)}
          </p>
        </div>
      </header>
      <div className="grid min-w-0 grid-cols-2 gap-3 min-[901px]:grid-cols-4">
        {(["pending", "alternative_offered", "approved", "rejected"] as const).map((key) => (
          <Card key={key} className="gap-0 py-3 [--card-spacing:--spacing(4)]">
            <CardContent className="grid gap-0.5">
              <CardDescription className="text-xs leading-normal">
                {t(($) => $.lessonRequests.states[key])}
              </CardDescription>
              <strong className="text-[1.375rem] leading-[1.3] font-semibold tabular-nums">
                {counts[key] ?? "—"}
              </strong>
              <CardDescription className="text-xs leading-normal">
                {t(($) => $.lessonRequests.metricHints[key])}
              </CardDescription>
            </CardContent>
          </Card>
        ))}
      </div>
      {notice}
      <Card className="min-w-0 gap-0 py-0">
        <CardHeader className="min-w-0 grid-cols-[minmax(0,1fr)] py-3">
          <ToggleGroup
            selectionMode="single"
            disallowEmptySelection
            aria-label={t(($) => $.lessonRequests.filter)}
            variant="segmented"
            spacing={0.5}
            className="w-full min-w-0 max-w-full min-[901px]:w-fit"
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              if (locked) return;
              const value = [...keys][0];
              if (["pending", "alternative_offered", "resolved", "all"].includes(String(value)))
                onFilter(value as RequestFilter);
            }}
          >
            {(["pending", "alternative_offered", "resolved", "all"] as const).map((key) => (
              <ToggleGroupItem
                key={key}
                id={key}
                isDisabled={locked || !filtersAvailable}
                className="h-7.5 min-w-0 shrink px-2.5 text-center leading-4 whitespace-normal min-[901px]:px-3"
              >
                {t(($) => $.lessonRequests.filters[key])}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </CardHeader>
        <CardContent className="min-w-0 pb-1">
          {loading ? (
            <MemberReadSkeleton label={t(($) => $.lessonRequests.loading)} />
          ) : rows === null ? (
            <p role="status" className="py-8 text-sm text-muted-foreground">
              {t(($) => $.lessonRequests.unread)}
            </p>
          ) : (
            <Table
              aria-label={t(($) => $.lessonRequests.title)}
              scrollRegionLabel={t(($) => $.lessonRequests.title)}
              className="min-w-136 leading-normal **:data-[slot=table-head]:leading-normal"
            >
              <TableHeader>
                <TableHead isRowHeader>{t(($) => $.lessonRequests.person)}</TableHead>
                <TableHead>{t(($) => $.lessonRequests.requested)}</TableHead>
                <TableHead>{t(($) => $.lessonRequests.instructor)}</TableHead>
                <TableHead>{t(($) => $.lessonRequests.created)}</TableHead>
                <TableHead className="last:pr-3 last:text-left">
                  {t(($) => $.lessonRequests.state)}
                </TableHead>
              </TableHeader>
              <TableBody
                renderEmptyState={() => (
                  <Empty>
                    <EmptyDescription>{t(($) => $.lessonRequests.empty)}</EmptyDescription>
                  </Empty>
                )}
              >
                {rows.map((row) => (
                  <TableRow
                    key={row.id}
                    id={row.id}
                    onAction={() => {
                      if (!locked) onOpen(row.id);
                    }}
                    className="cursor-pointer"
                  >
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <Avatar size="sm">
                          <AvatarFallback>{row.initials}</AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <p className="font-medium">{row.name}</p>
                          <p className="text-xs leading-normal text-muted-foreground">
                            {row.rights}
                          </p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">
                      <p>{row.requested}</p>
                      <p className="text-xs leading-normal text-muted-foreground">{row.interval}</p>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{row.instructor}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">
                      {row.created}
                    </TableCell>
                    <TableCell className="last:pr-3 last:text-left">
                      <RequestStatus
                        state={row.state}
                        alternativeAccepted={row.alternativeAccepted}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
        <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 bg-muted/30 [.border-t]:pt-2.5">
          <span className="text-[0.8125rem] text-muted-foreground tabular-nums">
            {rows
              ? t(($) => $.lessonRequests.showing, { count: rows.length })
              : t(($) => $.lessonRequests.unknown)}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <CardDescription className="text-[0.8125rem]">
              {t(($) => $.lessonRequests.openHint)}
            </CardDescription>
            {pagination}
          </div>
        </CardFooter>
      </Card>
    </div>
  );
}
export type RequestStage = "view" | "reject" | "alternative" | "approve";
export interface RequestDraft {
  reason: string;
  day: string;
  time: string;
  instructorId: string;
  roomId: string;
  sessionId: string;
  mode: "existing" | "create";
  capacity: string;
  accepted: boolean;
  windowException: boolean;
  offset: string;
}
export function LessonRequestSheet({
  name,
  subtitle,
  approvalTime,
  state,
  alternativeAccepted,
  stage,
  onStage,
  draft,
  onDraft,
  eligibility,
  note,
  outcome,
  durationMinutes,
  rooms,
  instructors,
  sessions,
  offsets = [],
  instructorFixed = false,
  notice,
  recovery,
  onClose,
  onSubmit,
  locked = false,
  pending = false,
  showDecisions = true,
  canCreateSession = true,
  canResolve = false,
  canApprove = canResolve,
  errors = {},
}: {
  name: string;
  subtitle: string;
  approvalTime?: string;
  state?: RequestState;
  alternativeAccepted?: boolean;
  stage: RequestStage;
  onStage: (stage: RequestStage) => void;
  draft: RequestDraft;
  onDraft: (draft: RequestDraft) => void;
  eligibility: { id: string; label: string; value: string; detail?: string }[] | null;
  note?: string;
  outcome?: ReactNode;
  durationMinutes?: number;
  rooms: { id: string; name: string }[];
  instructors: { id: string; name: string }[];
  sessions: { id: string; name: string }[];
  offsets?: { id: string; label: string }[];
  instructorFixed?: boolean;
  notice?: ReactNode;
  recovery?: ReactNode;
  onClose: () => void;
  onSubmit?: () => void;
  locked?: boolean;
  /** Hazırlık veya yazma sürerken basılan düğmede bekleme işareti gösterilir. */
  pending?: boolean;
  showDecisions?: boolean;
  canCreateSession?: boolean;
  canResolve?: boolean;
  canApprove?: boolean;
  errors?: Partial<Record<keyof RequestDraft, string>>;
}) {
  const { t } = useTranslation(),
    form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (Object.keys(errors).length)
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);
  const stageTitles = {
    reject: t(($) => $.lessonRequests.stageTitles.reject),
    alternative: t(($) => $.lessonRequests.stageTitles.alternative),
    approve: t(($) => $.lessonRequests.stageTitles.approve),
  };
  const submitLabels = {
    reject: t(($) => $.lessonRequests.submit.reject),
    alternative: t(($) => $.lessonRequests.submit.alternative),
    approve: t(($) => $.lessonRequests.submit.approve),
  };
  const change = <K extends keyof RequestDraft>(key: K, value: RequestDraft[K]) =>
    onDraft({
      ...draft,
      [key]: value,
      accepted: false,
      ...(["day", "time"].includes(key) ? { offset: "" } : {}),
    });
  const finalState = state && state !== "pending" && state !== "alternative_offered";
  const selectedSession = sessions.find((session) => session.id === draft.sessionId);
  const selectedLocation = rooms.find((room) => room.id === draft.roomId);
  const selectedInstructor = instructors.find((instructor) => instructor.id === draft.instructorId);
  return (
    <Sheet
      isOpen
      isDismissable={!locked}
      isKeyboardDismissDisabled={locked}
      showCloseButton={false}
      onOpenChange={(open) => {
        if (!open && !locked) onClose();
      }}
    >
      <SheetHeader className="relative pe-14">
        <SheetTitle>
          {stage === "view" ? t(($) => $.lessonRequests.detailTitle, { name }) : stageTitles[stage]}
        </SheetTitle>
        <SheetDescription className="tabular-nums">{subtitle}</SheetDescription>
        <Button
          className="absolute inset-e-4 top-4"
          variant="ghost"
          size="icon-sm"
          aria-label={t(($) => $.lessonRequests.close)}
          isDisabled={locked}
          onPress={onClose}
        >
          <XIcon />
        </Button>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4 overscroll-contain">
        {notice}
        {stage !== "view" && finalState && <RequestStatus state={state} />}
        {stage === "view" ? (
          <>
            <div className="flex flex-col items-start gap-2">
              {state && <RequestStatus state={state} alternativeAccepted={alternativeAccepted} />}
              {outcome ??
                (!finalState && (
                  <p className="text-sm text-muted-foreground">
                    {t(($) => $.lessonRequests.intentNote)}
                  </p>
                ))}
            </div>
            <p className="rounded-e-lg border-s-2 border-border bg-muted px-3 py-2.5 text-sm wrap-anywhere whitespace-pre-wrap">
              {note ?? t(($) => $.lessonRequests.noteUnavailable)}
            </p>
            <section>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                {t(($) => $.lessonRequests.eligibility)}
              </h3>
              <ItemGroup className="gap-0 overflow-hidden rounded-lg border border-border">
                {eligibility?.map((row) => (
                  <Item
                    key={row.id}
                    role="listitem"
                    className="rounded-none border-0 border-b border-border px-3 py-2.5 last:border-b-0"
                  >
                    <ItemContent>
                      <ItemTitle>{row.label}</ItemTitle>
                      <p className="text-[0.8125rem] text-muted-foreground">{row.value}</p>
                      {row.detail && <ItemDescription>{row.detail}</ItemDescription>}
                    </ItemContent>
                  </Item>
                ))}
              </ItemGroup>
              {eligibility === null && (
                <p className="text-sm text-muted-foreground">{t(($) => $.lessonRequests.unread)}</p>
              )}
            </section>
          </>
        ) : (
          <form
            ref={form}
            id="lesson-request-action"
            method="post"
            noValidate
            className="flex flex-col gap-4"
            aria-label={stageTitles[stage]}
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked) onSubmit?.();
            }}
          >
            <FieldGroup className="gap-4">
              {stage === "reject" && (
                <Field data-invalid={Boolean(errors.reason)}>
                  <FieldLabel htmlFor="request-reason">
                    {t(($) => $.lessonRequests.rejectReason)}
                  </FieldLabel>
                  <Textarea
                    id="request-reason"
                    name="reason"
                    value={draft.reason}
                    rows={3}
                    placeholder={t(($) => $.lessonRequests.rejectPlaceholder)}
                    required
                    disabled={locked}
                    aria-invalid={Boolean(errors.reason)}
                    aria-describedby={
                      errors.reason
                        ? "request-reason-hint request-reason-error"
                        : "request-reason-hint"
                    }
                    onChange={(event) => change("reason", event.target.value)}
                  />
                  <FieldDescription id="request-reason-hint">
                    {t(($) => $.lessonRequests.rejectHint)}
                  </FieldDescription>
                  <FieldError id="request-reason-error">{errors.reason}</FieldError>
                </Field>
              )}
              {stage === "alternative" && (
                <>
                  <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                    {(["day", "time"] as const).map((key) => (
                      <Field key={key} data-invalid={Boolean(errors[key])}>
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor={`request-${key}`}>
                            {t(($) => $.lessonRequests.fields[key])}
                          </FieldLabel>
                          {key === "time" && durationMinutes !== undefined && (
                            <span aria-hidden className="text-xs font-normal text-muted-foreground">
                              {durationMinutes} {t(($) => $.lessonRequests.minutes)}
                            </span>
                          )}
                        </div>
                        <Input
                          id={`request-${key}`}
                          name={key}
                          type={key === "day" ? "date" : "time"}
                          value={draft[key]}
                          required
                          disabled={locked}
                          aria-invalid={Boolean(errors[key])}
                          aria-describedby={errors[key] ? `request-${key}-error` : undefined}
                          onChange={(event) => change(key, event.target.value)}
                        />
                        <FieldError id={`request-${key}-error`}>{errors[key]}</FieldError>
                      </Field>
                    ))}
                  </div>
                  <Field>
                    <FieldLabel htmlFor="request-instructor">
                      {t(($) => $.lessonRequests.instructor)}
                    </FieldLabel>
                    <NativeSelect
                      id="request-instructor"
                      name="instructorId"
                      value={draft.instructorId}
                      disabled={locked}
                      onChange={(event) => change("instructorId", event.target.value)}
                    >
                      <NativeSelectOption value="">
                        {t(($) => $.lessonRequests.choose)}
                      </NativeSelectOption>
                      {instructors.map((row) => (
                        <NativeSelectOption key={row.id} value={row.id}>
                          {row.name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </Field>
                  {offsets.length > 0 && (
                    <Field>
                      <FieldLabel htmlFor="request-offset">
                        {t(($) => $.lessonRequests.offset)}
                      </FieldLabel>
                      <NativeSelect
                        id="request-offset"
                        name="offset"
                        value={draft.offset}
                        disabled={locked}
                        onChange={(event) => change("offset", event.target.value)}
                      >
                        <NativeSelectOption value="">
                          {t(($) => $.lessonRequests.choose)}
                        </NativeSelectOption>
                        {offsets.map((row) => (
                          <NativeSelectOption key={row.id} value={row.id}>
                            {row.label}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    </Field>
                  )}
                  <Field orientation="horizontal">
                    <Checkbox
                      id="request-window"
                      aria-labelledby="request-window-label"
                      isSelected={draft.windowException}
                      isDisabled={locked}
                      onChange={(value) => change("windowException", value)}
                    />
                    <FieldLabel id="request-window-label" htmlFor="request-window">
                      {t(($) => $.lessonRequests.windowException)}
                    </FieldLabel>
                  </Field>
                  {draft.windowException && (
                    <Field data-invalid={Boolean(errors.reason)}>
                      <FieldLabel htmlFor="request-window-reason">
                        {t(($) => $.lessonRequests.windowReason)}
                      </FieldLabel>
                      <Textarea
                        id="request-window-reason"
                        name="reason"
                        value={draft.reason}
                        disabled={locked}
                        required
                        aria-invalid={Boolean(errors.reason)}
                        aria-describedby={errors.reason ? "request-window-error" : undefined}
                        onChange={(event) => change("reason", event.target.value)}
                      />
                      <FieldError id="request-window-error">{errors.reason}</FieldError>
                    </Field>
                  )}
                </>
              )}
              {stage === "alternative" && (
                <Field>
                  <FieldLabel htmlFor="request-note">
                    {t(($) => $.lessonRequests.optionalNote)}
                  </FieldLabel>
                  <Textarea
                    id="request-note"
                    name="note"
                    disabled
                    value=""
                    aria-describedby="request-note-hint"
                  />
                  <FieldDescription id="request-note-hint">
                    {t(($) => $.lessonRequests.noteUnavailable)}
                  </FieldDescription>
                </Field>
              )}
              {stage === "approve" && (
                <>
                  <Field>
                    <FieldLabel htmlFor="request-mode">
                      {t(($) => $.lessonRequests.fields.mode)}
                    </FieldLabel>
                    <NativeSelect
                      id="request-mode"
                      name="mode"
                      value={draft.mode}
                      disabled={locked}
                      onChange={(event) =>
                        change("mode", event.target.value as "existing" | "create")
                      }
                    >
                      <NativeSelectOption value="existing">
                        {t(($) => $.lessonRequests.existingSession)}
                      </NativeSelectOption>
                      {canCreateSession && (
                        <NativeSelectOption value="create">
                          {t(($) => $.lessonRequests.createSession)}
                        </NativeSelectOption>
                      )}
                    </NativeSelect>
                  </Field>
                  {draft.mode === "existing" ? (
                    <Field data-invalid={Boolean(errors.sessionId)}>
                      <FieldLabel htmlFor="request-session">
                        {t(($) => $.lessonRequests.fields.sessionId)}
                      </FieldLabel>
                      <NativeSelect
                        id="request-session"
                        name="sessionId"
                        value={draft.sessionId}
                        required
                        disabled={locked}
                        aria-invalid={Boolean(errors.sessionId)}
                        aria-describedby={errors.sessionId ? "request-session-error" : undefined}
                        onChange={(event) => change("sessionId", event.target.value)}
                      >
                        <NativeSelectOption value="">
                          {t(($) => $.lessonRequests.choose)}
                        </NativeSelectOption>
                        {sessions.map((row) => (
                          <NativeSelectOption key={row.id} value={row.id}>
                            {row.name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <FieldError id="request-session-error">{errors.sessionId}</FieldError>
                    </Field>
                  ) : (
                    <>
                      <Field>
                        <FieldLabel htmlFor="request-room">
                          {t(($) => $.lessonRequests.fields.roomId)}
                        </FieldLabel>
                        <NativeSelect
                          id="request-room"
                          name="roomId"
                          value={draft.roomId}
                          required
                          disabled={locked}
                          aria-invalid={Boolean(errors.roomId)}
                          aria-describedby={errors.roomId ? "request-room-error" : undefined}
                          onChange={(event) => change("roomId", event.target.value)}
                        >
                          <NativeSelectOption value="">
                            {t(($) => $.lessonRequests.choose)}
                          </NativeSelectOption>
                          {rooms.map((row) => (
                            <NativeSelectOption key={row.id} value={row.id}>
                              {row.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                        <FieldError id="request-room-error">{errors.roomId}</FieldError>
                      </Field>
                      <Field data-invalid={Boolean(errors.instructorId)}>
                        <FieldLabel htmlFor="request-create-instructor">
                          {t(($) => $.lessonRequests.instructor)}
                        </FieldLabel>
                        <NativeSelect
                          id="request-create-instructor"
                          name="instructorId"
                          value={draft.instructorId}
                          disabled={locked || instructorFixed}
                          required
                          aria-invalid={Boolean(errors.instructorId)}
                          aria-describedby={
                            errors.instructorId ? "request-create-instructor-error" : undefined
                          }
                          onChange={(event) => change("instructorId", event.target.value)}
                        >
                          <NativeSelectOption value="">
                            {t(($) => $.lessonRequests.choose)}
                          </NativeSelectOption>
                          {instructors.map((row) => (
                            <NativeSelectOption key={row.id} value={row.id}>
                              {row.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                        <FieldError id="request-create-instructor-error">
                          {errors.instructorId}
                        </FieldError>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="request-capacity">
                          {t(($) => $.lessonRequests.fields.capacity)}
                        </FieldLabel>
                        <Input
                          id="request-capacity"
                          name="capacity"
                          value={draft.capacity}
                          inputMode="numeric"
                          required
                          disabled={locked}
                          aria-invalid={Boolean(errors.capacity)}
                          aria-describedby={errors.capacity ? "request-capacity-error" : undefined}
                          onChange={(event) => change("capacity", event.target.value)}
                        />
                        <FieldError id="request-capacity-error">{errors.capacity}</FieldError>
                      </Field>
                    </>
                  )}
                  <section className="flex flex-col gap-2">
                    <h3 className="text-xs font-medium text-muted-foreground">
                      {t(($) => $.lessonRequests.whenApproved)}
                    </h3>
                    <ItemGroup className="gap-0 overflow-hidden rounded-lg border border-border">
                      <Item
                        role="listitem"
                        className="rounded-none border-0 border-b border-border px-3 py-2.5"
                      >
                        <ItemContent>
                          <ItemTitle>{t(($) => $.lessonRequests.reservation)}</ItemTitle>
                          <ItemDescription>
                            {draft.mode === "existing"
                              ? (selectedSession?.name ??
                                t(($) => $.lessonRequests.fields.sessionId))
                              : [approvalTime, selectedLocation?.name, selectedInstructor?.name]
                                  .filter(Boolean)
                                  .join(" · ")}
                          </ItemDescription>
                        </ItemContent>
                      </Item>
                      <Item role="listitem" className="rounded-none border-0 px-3 py-2.5">
                        <ItemContent>
                          <ItemTitle>{t(($) => $.lessonRequests.eligibility)}</ItemTitle>
                          <ItemDescription>
                            {t(($) => $.lessonRequests.approveNote)}
                          </ItemDescription>
                        </ItemContent>
                      </Item>
                    </ItemGroup>
                  </section>
                  <Field orientation="horizontal">
                    <Checkbox
                      id="request-review"
                      aria-labelledby="request-review-label"
                      isSelected={draft.accepted}
                      isDisabled={locked}
                      onChange={(value) => onDraft({ ...draft, accepted: value })}
                    />
                    <FieldLabel id="request-review-label" htmlFor="request-review">
                      {t(($) => $.lessonRequests.approveReview)}
                    </FieldLabel>
                  </Field>
                </>
              )}
            </FieldGroup>
          </form>
        )}
        {recovery}
      </div>
      <SheetFooter key={stage} className="flex-wrap">
        {stage === "view" && (finalState || !showDecisions) ? (
          <Button variant="outline" isDisabled={locked} onPress={onClose}>
            {t(($) => $.lessonRequests.close)}
          </Button>
        ) : stage === "view" ? (
          <>
            <Button
              variant="ghost"
              className="me-auto text-destructive"
              isDisabled={locked || !canResolve}
              onPress={() => onStage("reject")}
            >
              {t(($) => $.lessonRequests.reject)}
            </Button>
            <Button
              variant="outline"
              isDisabled={locked || !canResolve}
              onPress={() => onStage("alternative")}
            >
              {t(($) => $.lessonRequests.alternative)}
            </Button>
            <Button isDisabled={locked || !canApprove} onPress={() => onStage("approve")}>
              {t(($) => $.lessonRequests.approve)}
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" isDisabled={locked} onPress={() => onStage("view")}>
              {t(($) => $.lessonRequests.back)}
            </Button>
            <PendingButton
              type="submit"
              form="lesson-request-action"
              pending={pending}
              isDisabled={locked || !onSubmit || (stage === "approve" && !draft.accepted)}
            >
              {submitLabels[stage]}
            </PendingButton>
          </>
        )}
      </SheetFooter>
    </Sheet>
  );
}
