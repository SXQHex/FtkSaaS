import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { StudioImpact } from "@ftksaas/api-contracts";
import { PendingButton } from "../../components/completion-notice";
import { XIcon } from "lucide-react";
import {
  Sheet,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from "@ftksaas/ui/components/sheet";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
  FieldSet,
  FieldLegend,
} from "@ftksaas/ui/components/field";
import { Button } from "@ftksaas/ui/components/button";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect } from "@ftksaas/ui/components/native-select";
import { Switch } from "@ftksaas/ui/components/switch";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Item, ItemGroup, ItemMedia, ItemContent } from "@ftksaas/ui/components/item";
import { RadioGroup, RadioGroupItem } from "@ftksaas/ui/components/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import type { StudioViewData } from "./studio-view";
import { StudioResourceForm } from "./resource-form";
import { resourceDraft } from "./studio";
import {
  closurePeriod,
  readClosureImpact,
  type ClosureContext,
  type ClosureDraft,
} from "./closure";

interface ClosureControl {
  enabled: boolean;
  pending?: boolean;
  context?: ClosureContext;
  previewRevision?: number;
  onSubmit: (draft: ClosureDraft, impact?: StudioImpact) => void;
  notice?: ReactNode;
  offsets?: { startOffsets: string[]; endOffsets: string[] };
}

export type StudioSheetSelection = {
  kind: "instructor" | "class" | "room" | "closure" | "agreement";
  id?: string;
  personId?: string;
  /** What a new record may be: an instructor's leave, a studio or room closure, or either. */
  leave?: boolean;
};

function closureFields(values: FormData, kind: ClosureDraft["kind"]) {
  const text = (key: string) => {
    const value = values.get(key);
    return typeof value === "string" ? value : "";
  };
  return {
    kind,
    target: text("target"),
    from: text("from"),
    to: text("to"),
    reason: text("reason"),
    startOffset: text("startOffset"),
    endOffset: text("endOffset"),
  };
}

export function StudioSheets({
  selection,
  onClose,
  data,
  footerActions,
  preventClose = false,
  readOnlyInstructor = false,
  instructorNotice,
  closureControl,
}: {
  selection?: StudioSheetSelection;
  onClose: () => void;
  data: StudioViewData;
  footerActions?: ReactNode;
  preventClose?: boolean;
  readOnlyInstructor?: boolean;
  instructorNotice?: string;
  closureControl?: ClosureControl;
}) {
  if (!selection) return null;
  if (selection.kind === "room" || selection.kind === "class") {
    const room = data.rooms.find((item) => item.id === selection.id);
    const lesson = data.classes.find((item) => item.id === selection.id);
    return (
      <StudioResourceForm
        key={`${selection.kind}:${selection.id ?? "new"}`}
        selection={{ kind: selection.kind, id: selection.id }}
        initial={{
          ...resourceDraft(),
          name: (selection.kind === "room" ? room?.name : lesson?.name) ?? "",
          capacity: room?.capacity == null ? "" : String(room.capacity),
          active: room?.active ?? true,
          disciplineId: lesson?.disciplineId ?? "",
          externalOpen: lesson?.externalOpen ?? false,
          waitlist: lesson?.waitlist ?? false,
        }}
        disciplines={data.disciplines}
        onClose={onClose}
      />
    );
  }
  return (
    <StudioSheetForm
      key={`${selection.kind}:${selection.id ?? "new"}`}
      selection={selection}
      onClose={onClose}
      data={data}
      footerActions={footerActions}
      preventClose={preventClose}
      readOnlyInstructor={readOnlyInstructor}
      instructorNotice={instructorNotice}
      closureControl={closureControl}
    />
  );
}

function StudioSheetForm({
  selection,
  onClose,
  data,
  footerActions,
  preventClose,
  readOnlyInstructor,
  instructorNotice,
  closureControl,
}: {
  selection: StudioSheetSelection;
  onClose: () => void;
  data: StudioViewData;
  footerActions?: ReactNode;
  preventClose: boolean;
  readOnlyInstructor: boolean;
  instructorNotice?: string;
  closureControl?: ClosureControl;
}) {
  const { t } = useTranslation();
  const [closureScope, setClosureScope] = useState(selection.leave ? "instructor" : "center");
  const closureKind =
    closureScope === "center" || closureScope === "room" ? closureScope : "person";
  const [periodFields, setPeriodFields] = useState({
    target: "",
    from: "",
    to: "",
    startOffset: "",
    endOffset: "",
  });
  const [sessionAction, setSessionAction] = useState<"keep" | "cancel">("cancel");
  const [notifyMembers, setNotifyMembers] = useState(true);
  const closureContext = closureControl?.context;
  const canPreview = Boolean(
    closureContext &&
    periodFields.from &&
    periodFields.to &&
    periodFields.from <= periodFields.to &&
    (closureKind === "center" || periodFields.target),
  );
  const impact = useQuery({
    queryKey: [
      "studio-closure-draft-impact",
      closureContext?.scope,
      closureKind,
      periodFields,
      closureControl?.previewRevision,
    ],
    enabled: canPreview,
    retry: false,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      if (!closureContext) throw new Error("STUDIO_UNAVAILABLE");
      const { resource, interval } = await closurePeriod(closureContext, {
        ...periodFields,
        kind: closureKind,
      });
      return readClosureImpact(closureContext.scope, resource, interval, signal);
    },
  });
  const [feeModel, setFeeModel] = useState("session");
  const instructor = data.instructors.find((item) => item.id === selection.id);
  const lesson = data.classes.find((item) => item.id === selection.id);
  const room = data.rooms.find((item) => item.id === selection.id);
  const closure = data.closures.find((item) => item.id === selection.id);
  const agreement = data.agreements.find((item) => item.id === selection.id);
  const addClosure = selection.leave ? t(($) => $.studio.leave.add) : t(($) => $.studio.addClosure);
  const titles = {
    instructor: instructor ? t(($) => $.studio.editInstructor) : t(($) => $.studio.addInstructor),
    class: lesson ? t(($) => $.studio.editClass) : t(($) => $.studio.addClass),
    room: room ? t(($) => $.studio.editRoom) : t(($) => $.studio.addRoom),
    closure: closure
      ? closure.leave
        ? t(($) => $.studio.leave.details)
        : t(($) => $.studio.closureDetails)
      : addClosure,
    agreement: t(($) => $.studio.prepareAgreement),
  };
  return (
    <Sheet
      isOpen
      onOpenChange={(open) => {
        if (!open && !preventClose) onClose();
      }}
      isDismissable={!preventClose}
      isKeyboardDismissDisabled={preventClose}
      showCloseButton={false}
    >
      <SheetHeader className="relative pr-16">
        <SheetTitle className="leading-[1.4] tracking-[-0.01em] break-words">
          {titles[selection.kind]}
        </SheetTitle>
        <SheetDescription className="leading-normal">
          {selection.kind === "agreement"
            ? t(($) => $.studio.agreementSheetDescription)
            : selection.kind === "closure"
              ? t(($) => $.studio.closuresDescription)
              : t(($) => $.studio.sheetDescription)}
        </SheetDescription>
        <SheetClose
          isDisabled={preventClose}
          aria-label={t(($) => $.studio.close)}
          variant="ghost"
          size="icon-sm"
          className="absolute top-4 right-5"
        >
          <XIcon />
        </SheetClose>
      </SheetHeader>
      <form
        id="studio-editor"
        className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
        aria-label={titles[selection.kind]}
        onChange={(event) => {
          if (!closureControl) return;
          const { target, from, to, startOffset, endOffset } = closureFields(
            new FormData(event.currentTarget),
            closureKind,
          );
          setPeriodFields({ target, from, to, startOffset, endOffset });
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !closureControl?.enabled ||
            selection.kind !== "closure" ||
            selection.id ||
            impact.isFetching
          )
            return;
          const draft = closureFields(new FormData(event.currentTarget), closureKind);
          const matchesPreview =
            draft.target === periodFields.target &&
            draft.from === periodFields.from &&
            draft.to === periodFields.to &&
            draft.startOffset === periodFields.startOffset &&
            draft.endOffset === periodFields.endOffset;
          closureControl.onSubmit(
            { ...draft, sessionAction, notifyMembers },
            matchesPreview && !impact.isError ? impact.data : undefined,
          );
        }}
      >
        <FieldGroup className="gap-4">
          {closureControl?.notice}
          {instructorNotice && (
            <p role="status" className="text-sm text-muted-foreground">
              {instructorNotice}
            </p>
          )}
          {selection.kind === "instructor" && (
            <>
              <Field className="gap-1">
                <FieldLabel htmlFor="instructor-name">{t(($) => $.studio.fullName)}</FieldLabel>
                <Input
                  id="instructor-name"
                  name="name"
                  defaultValue={instructor?.name ?? ""}
                  readOnly={readOnlyInstructor}
                  autoComplete="name"
                  required
                />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="instructor-email">{t(($) => $.studio.email)}</FieldLabel>
                <Input
                  type="email"
                  id="instructor-email"
                  name="email"
                  defaultValue={instructor?.email ?? ""}
                  readOnly={readOnlyInstructor}
                  autoComplete="email"
                  required
                />
              </Field>
              <FieldSet className="gap-3">
                <FieldLegend variant="label">{t(($) => $.studio.teachingDisciplines)}</FieldLegend>
                {readOnlyInstructor ? (
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.classAssignmentsUnknown)}
                  </FieldDescription>
                ) : data.classes.length ? (
                  <ItemGroup>
                    {data.classes.map((item) => (
                      <Item
                        key={item.id}
                        role="listitem"
                        size="xs"
                        variant="outline"
                        className="rounded-lg px-3.5 py-2.5"
                      >
                        <ItemMedia>
                          <Checkbox
                            name="classes"
                            value={item.id}
                            defaultSelected={instructor?.classIds.includes(item.id) ?? false}
                            aria-labelledby={`instructor-class-${item.id}`}
                          />
                        </ItemMedia>
                        <ItemContent>
                          <FieldLabel id={`instructor-class-${item.id}`}>{item.name}</FieldLabel>
                          <FieldDescription variant="hint">{item.room ?? "—"}</FieldDescription>
                        </ItemContent>
                      </Item>
                    ))}
                  </ItemGroup>
                ) : (
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {t(($) => $.studio.noClasses)}
                  </p>
                )}
              </FieldSet>
              <Field orientation="horizontal">
                <div className="flex-1">
                  <FieldLabel id="instructor-active-label">{t(($) => $.studio.active)}</FieldLabel>
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.instructorActiveDescription)}
                  </FieldDescription>
                </div>
                <Switch
                  name="active"
                  isDisabled={readOnlyInstructor}
                  aria-labelledby="instructor-active-label"
                  defaultSelected={instructor?.active ?? true}
                />
              </Field>
            </>
          )}
          {selection.kind === "closure" &&
            (closure ? (
              <>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 text-[0.8125rem]">
                  <dt className="text-muted-foreground">{t(($) => $.studio.period)}</dt>
                  <dd>{closure.period}</dd>
                  <dt className="text-muted-foreground">{t(($) => $.studio.scope)}</dt>
                  <dd>{closure.scope}</dd>
                  <dt className="text-muted-foreground">{t(($) => $.studio.reason)}</dt>
                  <dd>{closure.reason}</dd>
                  <dt className="text-muted-foreground">{t(($) => $.studio.status)}</dt>
                  <dd>{closure.status}</dd>
                </dl>
                <div>
                  <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                    {t(($) => $.studio.affectedSessions)}
                  </h3>
                  <p className="text-[0.8125rem] text-muted-foreground">
                    {closure.affectedSessions ?? "—"}
                  </p>
                </div>
              </>
            ) : (
              <FieldSet
                className="gap-4"
                disabled={closureControl ? !closureControl.enabled : false}
              >
                <FieldLegend className="sr-only">{addClosure}</FieldLegend>
                {!selection.leave && (
                  <Field className="gap-2">
                    <FieldLabel id="closure-scope-label">{t(($) => $.studio.scope)}</FieldLabel>
                    <ToggleGroup
                      variant="segmented"
                      size="segmented"
                      selectionMode="single"
                      disallowEmptySelection
                      aria-labelledby="closure-scope-label"
                      selectedKeys={new Set([closureScope])}
                      isDisabled={closureControl ? !closureControl.enabled : false}
                      onSelectionChange={(keys) => {
                        if (!closureControl || closureControl.enabled) {
                          setClosureScope(String([...keys][0]));
                          setPeriodFields((fields) => ({ ...fields, target: "" }));
                        }
                      }}
                    >
                      <ToggleGroupItem id="center">{t(($) => $.studio.title)}</ToggleGroupItem>
                      <ToggleGroupItem id="room">{t(($) => $.studio.room)}</ToggleGroupItem>
                      {selection.leave === undefined && (
                        <ToggleGroupItem id="instructor">
                          {t(($) => $.studio.instructorLeave)}
                        </ToggleGroupItem>
                      )}
                    </ToggleGroup>
                  </Field>
                )}
                {closureScope !== "center" && (
                  <Field className="gap-1">
                    <FieldLabel htmlFor="closure-target">
                      {closureScope === "room"
                        ? t(($) => $.studio.room)
                        : t(($) => $.studio.instructor)}
                    </FieldLabel>
                    <NativeSelect
                      key={closureScope}
                      className="w-full"
                      id="closure-target"
                      name="target"
                      defaultValue=""
                      required
                    >
                      <option value="">{t(($) => $.studio.choose)}</option>
                      {(closureScope === "room" ? data.rooms : data.instructors).map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                )}
                <FieldGroup className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
                  <Field className="gap-1">
                    <FieldLabel htmlFor="closure-from">{t(($) => $.studio.start)}</FieldLabel>
                    <Input type="date" id="closure-from" name="from" required />
                  </Field>
                  <Field className="gap-1">
                    <FieldLabel htmlFor="closure-to">{t(($) => $.studio.endInclusive)}</FieldLabel>
                    <Input type="date" id="closure-to" name="to" required />
                  </Field>
                </FieldGroup>
                {closureControl?.offsets &&
                  (["startOffsets", "endOffsets"] as const).map(
                    (key) =>
                      closureControl.offsets![key].length > 0 && (
                        <Field key={key} className="gap-1">
                          <FieldLabel htmlFor={`closure-${key}`}>
                            {key === "startOffsets"
                              ? t(($) => $.studio.closureStartOffset)
                              : t(($) => $.studio.closureEndOffset)}
                          </FieldLabel>
                          <NativeSelect
                            id={`closure-${key}`}
                            name={key === "startOffsets" ? "startOffset" : "endOffset"}
                            defaultValue=""
                            required
                            className="w-full"
                          >
                            <option value="">{t(($) => $.studio.choose)}</option>
                            {closureControl.offsets![key].map((offset, index) => (
                              <option key={offset} value={offset}>
                                {index + 1}. 00:00
                              </option>
                            ))}
                          </NativeSelect>
                        </Field>
                      ),
                  )}
                <Field className="gap-1">
                  <FieldLabel htmlFor="closure-reason">{t(($) => $.studio.reason)}</FieldLabel>
                  <NativeSelect
                    className="w-full"
                    id="closure-reason"
                    name="reason"
                    defaultValue=""
                    required
                  >
                    <option value="">{t(($) => $.studio.chooseReason)}</option>
                    {!selection.leave && (
                      <>
                        <option>{t(($) => $.studio.holiday)}</option>
                        <option>{t(($) => $.studio.maintenance)}</option>
                      </>
                    )}
                    {selection.leave !== false && (
                      <>
                        <option>{t(($) => $.studio.annualLeave)}</option>
                        <option>{t(($) => $.studio.illness)}</option>
                      </>
                    )}
                    <option>{t(($) => $.studio.other)}</option>
                  </NativeSelect>
                </Field>
                <FieldSet className="gap-3">
                  <FieldLegend variant="label">{t(($) => $.studio.affectedSessions)}</FieldLegend>
                  <RadioGroup
                    aria-label={t(($) => $.studio.affectedSessions)}
                    value={sessionAction}
                    onChange={(value) => setSessionAction(value === "cancel" ? "cancel" : "keep")}
                    isDisabled={closureControl ? !closureControl.enabled : false}
                  >
                    <ItemGroup>
                      <Item
                        role="listitem"
                        variant="outline"
                        size="xs"
                        className="rounded-lg p-3 has-data-selected:border-foreground"
                      >
                        <Field orientation="horizontal">
                          <RadioGroupItem value="cancel" aria-labelledby="closure-cancel-label" />
                          <div>
                            <FieldLabel id="closure-cancel-label">
                              {t(($) => $.studio.cancelSessions)}
                            </FieldLabel>
                            <FieldDescription variant="hint">
                              {t(($) => $.studio.cancelSessionsDescription)}
                            </FieldDescription>
                          </div>
                        </Field>
                      </Item>
                      <Item
                        role="listitem"
                        variant="outline"
                        size="xs"
                        className="rounded-lg p-3 has-data-selected:border-foreground"
                      >
                        <Field orientation="horizontal">
                          <RadioGroupItem value="keep" aria-labelledby="closure-keep-label" />
                          <div>
                            <FieldLabel id="closure-keep-label">
                              {t(($) => $.studio.keepSessions)}
                            </FieldLabel>
                            <FieldDescription variant="hint">
                              {t(($) => $.studio.keepSessionsDescription)}
                            </FieldDescription>
                          </div>
                        </Field>
                      </Item>
                    </ItemGroup>
                  </RadioGroup>
                </FieldSet>
                <div>
                  <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                    {t(($) => $.studio.impact)}
                  </h3>
                  <ItemGroup>
                    <Item role="listitem" variant="outline" size="xs" className="rounded-lg">
                      <ItemContent>
                        <FieldDescription variant="hint" aria-live="polite">
                          {impact.data && !impact.isError
                            ? t(($) => $.studio.closureImpactSummary, {
                                sessions: impact.data.total,
                                reservations: impact.data.reservations,
                              })
                            : impact.isFetching
                              ? t(($) => $.studio.loading)
                              : t(($) => $.studio.impactPending)}
                        </FieldDescription>
                        {canPreview && impact.isError && (
                          <Button variant="outline" size="sm" onPress={() => void impact.refetch()}>
                            {t(($) => $.studio.retryRead)}
                          </Button>
                        )}
                      </ItemContent>
                    </Item>
                  </ItemGroup>
                </div>
                <Field orientation="horizontal">
                  <div className="flex-1">
                    <FieldLabel id="closure-notify-label">
                      {t(($) => $.studio.notifyMembers)}
                    </FieldLabel>
                  </div>
                  <Switch
                    aria-labelledby="closure-notify-label"
                    isSelected={sessionAction === "cancel" && notifyMembers}
                    onChange={setNotifyMembers}
                    isDisabled={sessionAction !== "cancel" || !closureControl?.enabled}
                  />
                </Field>
              </FieldSet>
            ))}
          {selection.kind === "agreement" && (
            <>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-instructor">
                  {t(($) => $.studio.instructor)}
                </FieldLabel>
                <NativeSelect
                  className="w-full"
                  id="agreement-instructor"
                  name="instructor"
                  defaultValue={agreement?.instructorId ?? ""}
                  required
                >
                  <option value="">{t(($) => $.studio.chooseInstructor)}</option>
                  {data.instructors.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field className="gap-2">
                <FieldLabel id="agreement-model-label">{t(($) => $.studio.feeModel)}</FieldLabel>
                <ToggleGroup
                  variant="segmented"
                  size="segmented"
                  selectionMode="single"
                  disallowEmptySelection
                  aria-labelledby="agreement-model-label"
                  selectedKeys={new Set([feeModel])}
                  onSelectionChange={(keys) => setFeeModel(String([...keys][0]))}
                >
                  <ToggleGroupItem id="session">{t(($) => $.studio.perSession)}</ToggleGroupItem>
                  <ToggleGroupItem id="hour" isDisabled>
                    {t(($) => $.studio.hourly)}
                  </ToggleGroupItem>
                  <ToggleGroupItem id="participant">
                    {t(($) => $.studio.perParticipant)}
                  </ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription variant="hint">
                  {t(($) => $.studio.hourlyUnavailable)}
                </FieldDescription>
              </Field>
              <FieldGroup className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-fee">{t(($) => $.studio.feeAmount)}</FieldLabel>
                  <Input id="agreement-fee" name="fee" inputMode="decimal" required />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-minimum">
                    {t(($) => $.studio.minimumFee)}
                  </FieldLabel>
                  <Input id="agreement-minimum" name="minimum" inputMode="decimal" disabled />
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.minimumUnavailable)}
                  </FieldDescription>
                </Field>
              </FieldGroup>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-effective">
                  {t(($) => $.studio.effectiveDate)}
                </FieldLabel>
                <Input
                  type="datetime-local"
                  className="w-full"
                  id="agreement-effective"
                  name="effective"
                  required
                />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-end">
                  {t(($) => $.studio.agreementValidUntil)}
                </FieldLabel>
                <Input id="agreement-end" name="effectiveEnd" type="datetime-local" required />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-discipline">
                  {t(($) => $.studio.discipline)}
                </FieldLabel>
                <NativeSelect
                  className="w-full"
                  id="agreement-discipline"
                  name="discipline"
                  defaultValue=""
                  required
                >
                  <option value="">{t(($) => $.studio.chooseDiscipline)}</option>
                  {data.disciplines.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-format">
                  {t(($) => $.studio.lessonFormat)}
                </FieldLabel>
                <NativeSelect
                  className="w-full"
                  id="agreement-format"
                  name="format"
                  defaultValue=""
                  required
                >
                  <option value="">{t(($) => $.studio.choose)}</option>
                  <option value="group">{t(($) => $.studio.groupLesson)}</option>
                  <option value="private">{t(($) => $.studio.privateLesson)}</option>
                </NativeSelect>
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-currency">{t(($) => $.studio.currency)}</FieldLabel>
                <Input
                  id="agreement-currency"
                  name="currency"
                  autoComplete="transaction-currency"
                  required
                />
              </Field>
              <FieldSet className="gap-3">
                <FieldLegend variant="label">{t(($) => $.studio.roomShare)}</FieldLegend>
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-room-share">
                    {t(($) => $.studio.roomShareKind)}
                  </FieldLabel>
                  <NativeSelect
                    className="w-full"
                    id="agreement-room-share"
                    name="roomShareKind"
                    defaultValue=""
                    required
                  >
                    <option value="">{t(($) => $.studio.choose)}</option>
                    <option value="free">{t(($) => $.studio.roomShareFree)}</option>
                    <option value="fixed">{t(($) => $.studio.roomShareFixed)}</option>
                    <option value="percentage">{t(($) => $.studio.roomSharePercentage)}</option>
                  </NativeSelect>
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-room-amount">
                    {t(($) => $.studio.roomShareAmount)}
                  </FieldLabel>
                  <Input id="agreement-room-amount" name="roomShareAmount" inputMode="decimal" />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="agreement-room-order">
                    {t(($) => $.studio.roomShareOrder)}
                  </FieldLabel>
                  <NativeSelect
                    className="w-full"
                    id="agreement-room-order"
                    name="roomShareOrder"
                    defaultValue=""
                    required
                  >
                    <option value="">{t(($) => $.studio.choose)}</option>
                    <option value="before_instructor_share">
                      {t(($) => $.studio.roomShareBefore)}
                    </option>
                    <option value="after_instructor_share">
                      {t(($) => $.studio.roomShareAfter)}
                    </option>
                  </NativeSelect>
                </Field>
              </FieldSet>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-reason">
                  {t(($) => $.studio.publishReason)}
                </FieldLabel>
                <Input id="agreement-reason" name="reason" required />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="agreement-note">{t(($) => $.studio.versionNote)}</FieldLabel>
                <Input id="agreement-note" name="note" />
                <FieldDescription variant="hint">{t(($) => $.studio.optional)}</FieldDescription>
              </Field>
              <div>
                <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                  {t(($) => $.studio.impact)}
                </h3>
                <ItemGroup>
                  <Item role="listitem" variant="outline" size="xs" className="rounded-lg">
                    <ItemContent>
                      <FieldDescription variant="hint">
                        {t(($) => $.studio.impactPending)}
                      </FieldDescription>
                    </ItemContent>
                  </Item>
                </ItemGroup>
              </div>
              <div>
                <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                  {t(($) => $.studio.versions)}
                </h3>
                <ul className="flex flex-col gap-2 text-[0.8125rem]">
                  {data.agreements
                    .filter((item) => item.instructorId === agreement?.instructorId)
                    .map((item) => (
                      <li key={item.id} className="flex flex-wrap justify-between gap-2">
                        <span>
                          {item.version} · {item.effective}
                        </span>
                        <span>{item.fee}</span>
                      </li>
                    ))}
                </ul>
              </div>
              <Field orientation="horizontal">
                <Checkbox name="impactAccepted" aria-labelledby="agreement-impact-label" />
                <div>
                  <FieldLabel id="agreement-impact-label">
                    {t(($) => $.studio.impactAccepted)}
                  </FieldLabel>
                  <FieldDescription variant="hint">
                    {t(($) => $.studio.earningsUnchanged)}
                  </FieldDescription>
                </div>
              </Field>
            </>
          )}
        </FieldGroup>
      </form>
      <SheetFooter className="flex-wrap">
        {footerActions}
        <Button variant="outline" isDisabled={preventClose} onPress={onClose}>
          {t(($) => $.studio.cancel)}
        </Button>
        {!closure && (
          <PendingButton
            pending={closureControl?.pending ?? false}
            type="submit"
            form="studio-editor"
            isDisabled={!closureControl?.enabled || impact.isFetching}
          >
            {selection.kind === "agreement"
              ? t(($) => $.studio.publishVersion)
              : selection.kind === "closure"
                ? selection.leave
                  ? t(($) => $.studio.leave.save)
                  : t(($) => $.studio.saveClosure)
                : !selection.id && selection.kind === "instructor"
                  ? t(($) => $.studio.saveAndInvite)
                  : !selection.id && selection.kind === "class"
                    ? t(($) => $.studio.createClass)
                    : !selection.id && selection.kind === "room"
                      ? t(($) => $.studio.createRoom)
                      : t(($) => $.studio.save)}
          </PendingButton>
        )}
      </SheetFooter>
    </Sheet>
  );
}
