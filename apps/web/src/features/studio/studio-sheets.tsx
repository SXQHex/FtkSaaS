import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { lateAppearance } from "../../lib/late-appearance";
import { cn } from "@ftksaas/ui/lib/utils";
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
import { Text } from "react-aria-components";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@ftksaas/ui/components/alert-dialog";
import type { StudioViewData } from "./studio-view";
import { temporaryReadRetry } from "../../lib/backend";
import { ClosureImpact } from "./closure-impact";
import { FactList } from "../../components/fact-list";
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
  /** What a new record may be: an instructor's leave, or a studio or room closure. */
  leave?: boolean;
};

/** The panels drawn here; resources and agreements have their own editors. */
type StudioPanelSelection = StudioSheetSelection & { kind: "instructor" | "closure" };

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
  instructorLoading = false,
  instructorDescription,
  instructorNotice,
  closureControl,
  closureEffect,
}: {
  selection: StudioPanelSelection;
  onClose: () => void;
  data: StudioViewData;
  footerActions?: ReactNode;
  preventClose?: boolean;
  readOnlyInstructor?: boolean;
  instructorLoading?: boolean;
  instructorDescription?: string;
  instructorNotice?: string;
  closureControl?: ClosureControl;
  /** What an existing closure touches; absent once it is cancelled or rejected. */
  closureEffect?: ReactNode;
}) {
  return (
    <StudioSheetForm
      key={`${selection.kind}:${selection.id ?? "new"}`}
      selection={selection}
      onClose={onClose}
      data={data}
      footerActions={footerActions}
      preventClose={preventClose}
      readOnlyInstructor={readOnlyInstructor}
      instructorLoading={instructorLoading}
      instructorDescription={instructorDescription}
      instructorNotice={instructorNotice}
      closureControl={closureControl}
      closureEffect={closureEffect}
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
  instructorLoading,
  instructorDescription,
  instructorNotice,
  closureControl,
  closureEffect,
}: {
  selection: StudioPanelSelection;
  onClose: () => void;
  data: StudioViewData;
  footerActions?: ReactNode;
  preventClose: boolean;
  readOnlyInstructor: boolean;
  instructorLoading: boolean;
  instructorDescription?: string;
  instructorNotice?: string;
  closureControl?: ClosureControl;
  /** What an existing closure touches; absent once it is cancelled or rejected. */
  closureEffect?: ReactNode;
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
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState<ClosureDraft>();
  const closureContext = closureControl?.context;
  const canPreview = Boolean(
    closureContext &&
    periodFields.from &&
    periodFields.to &&
    periodFields.from <= periodFields.to &&
    (closureKind === "center" || periodFields.target),
  );
  const closureFilled =
    periodFields.from &&
    periodFields.to &&
    reason &&
    (closureKind === "center" || periodFields.target);
  const impact = useQuery({
    queryKey: [
      "studio-closure-draft-impact",
      closureContext?.scope,
      closureKind,
      periodFields,
      closureControl?.previewRevision,
    ],
    enabled: canPreview,
    staleTime: 0,
    ...temporaryReadRetry,
    queryFn: async (context) => {
      if (!closureContext) throw new Error("STUDIO_UNAVAILABLE");
      const { resource, interval } = await closurePeriod(closureContext, {
        ...periodFields,
        kind: closureKind,
      });
      return readClosureImpact(closureContext.scope, resource, interval, context);
    },
  });
  const instructor = data.instructors.find((item) => item.id === selection.id);
  const closure = data.closures.find((item) => item.id === selection.id);
  const addClosure = selection.leave ? t(($) => $.studio.leave.add) : t(($) => $.studio.addClosure);
  const titles = {
    instructor: instructor?.name ?? t(($) => $.studio.addInstructor),
    closure: closure
      ? closure.personId !== null
        ? t(($) => $.studio.leave.details)
        : t(($) => $.studio.closureDetails)
      : addClosure,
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
          {closure
            ? closure.period
            : selection.kind === "closure"
              ? t(($) => $.studio.closuresDescription)
              : (instructorDescription ?? t(($) => $.studio.sheetDescription))}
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
          const next = { ...draft, sessionAction, notifyMembers };
          const shown = matchesPreview && !impact.isError ? impact.data : undefined;
          if (shown?.total || shown?.events_total) setConfirming(next);
          else closureControl.onSubmit(next, shown);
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
                {instructorLoading ? (
                  <p role="status" className={cn("text-sm text-muted-foreground", lateAppearance)}>
                    {t(($) => $.studio.loading)}
                  </p>
                ) : readOnlyInstructor ? (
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
                <FactList
                  facts={[
                    { label: t(($) => $.studio.scope), value: closure.scope, quiet: true },
                    { label: t(($) => $.studio.period), value: closure.period, quiet: true },
                    { label: t(($) => $.studio.reason), value: closure.reason, quiet: true },
                    { label: t(($) => $.studio.status), value: closure.status, quiet: true },
                  ]}
                />
                {closureEffect && (
                  <div>
                    <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                      {t(($) => $.studio.impact)}
                    </h3>
                    {closureEffect}
                  </div>
                )}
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
                                {t(($) => $.studio.closureOffsetTime, { index: index + 1 })}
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
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    required
                  >
                    <option value="">{t(($) => $.studio.chooseReason)}</option>
                    {!selection.leave && (
                      <>
                        <option>{t(($) => $.studio.holiday)}</option>
                        <option>{t(($) => $.studio.maintenance)}</option>
                      </>
                    )}
                    {selection.leave && (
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
                  <ClosureImpact summary impact={impact} />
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
        </FieldGroup>
      </form>
      <SheetFooter className="flex-wrap">
        {footerActions}
        <Button variant="outline" isDisabled={preventClose} onPress={onClose}>
          {closure ? t(($) => $.studio.close) : t(($) => $.studio.cancel)}
        </Button>
        {!closure && (
          <PendingButton
            pending={closureControl?.pending ?? false}
            type="submit"
            form="studio-editor"
            isDisabled={!closureControl?.enabled || impact.isFetching || !closureFilled}
          >
            {selection.kind === "instructor"
              ? t(($) => $.studio.save)
              : selection.leave
                ? t(($) => $.studio.leave.save)
                : t(($) => $.studio.saveClosure)}
          </PendingButton>
        )}
      </SheetFooter>
      <AlertDialog
        isOpen={confirming !== undefined}
        overlayClassName="bg-black/45 supports-backdrop-filter:backdrop-blur-none"
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
        onOpenChange={(open) => {
          if (!open) setConfirming(undefined);
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {confirming?.sessionAction === "cancel" && impact.data?.total
              ? t(($) => $.studio.closureConfirm, { count: impact.data.total })
              : t(($) => $.studio.closureConfirmKeep)}
          </AlertDialogTitle>
        </AlertDialogHeader>
        <Text slot="description" elementType="div">
          <ClosureImpact impact={impact} timezone={closureContext?.center.timezone} />
        </Text>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>{t(($) => $.studio.cancel)}</AlertDialogCancel>
          <AlertDialogAction
            slot={null}
            variant={confirming?.sessionAction === "cancel" ? "destructive" : "default"}
            isDisabled={impact.isFetching || impact.isError}
            onPress={() => {
              if (confirming) closureControl?.onSubmit(confirming, impact.data);
              setConfirming(undefined);
            }}
          >
            {selection.leave ? t(($) => $.studio.leave.save) : t(($) => $.studio.saveClosure)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialog>
    </Sheet>
  );
}
