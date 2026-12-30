import { personInitials } from "../../lib/person-initials";
import { StudioList, StudioListEmpty } from "../../components/studio-list";
import { Link as AriaLink } from "react-aria-components";
import { useState, type ReactNode } from "react";
import { lateAppearance } from "../../lib/late-appearance";
import { useTranslation } from "react-i18next";
import { CheckIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Progress } from "@ftksaas/ui/components/progress";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import type { StudioSheetSelection } from "./studio-sheets";
import { ReadRetryButton } from "../../components/read-retry-button";
import { studioPageSection, type StudioPageKey, type StudioSection } from "./studio-section";

export interface StudioInstructor {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
  classes: string[];
  classesRead: boolean;
  weeklySessions: number | null;
  classIds: string[];
}
export interface StudioRoom {
  id: string;
  name: string;
  capacity: number | null;
  active: boolean;
  classes: string[];
  weeklySessions: number | null;
  effects?: { count: number };
}
export interface StudioClass {
  id: string;
  name: string;
  discipline: string | null;
  hasProgram: boolean;
  instructorsRead: boolean;
  durations: number[];
  capacities: number[];
  room: string | null;
  instructor: string | null;
  weeklySessions: number | null;
  active: boolean;
  disciplineId: string | null;
  externalOpen: boolean;
  waitlist: boolean;
}
export interface StudioClosure {
  id: string;
  period: string;
  scope: string;
  reason: string;
  affectedSessions: number | null;
  status: string;
  past: boolean;
  /** The instructor on leave; null when the studio or a room is closed. */
  personId: string | null;
  cancelled?: boolean;
}
export interface StudioAgreement {
  id: string;
  instructorId: string;
  instructor: string;
  model: string;
  fee: string;
  effective: string;
  version: string;
  weeklyEstimate: string | null;
  documentStatus?: "accepted" | "pending" | "invalidated";
  /** Pays only the sessions of one accepted offer; the instructor still needs an agreement. */
  sessionOnly?: boolean;
}
export interface StudioViewData {
  instructors: StudioInstructor[];
  rooms: StudioRoom[];
  roomLimit: number | null;
  roomsUnlimited?: boolean;
  classes: StudioClass[];
  closures: StudioClosure[];
  agreements: StudioAgreement[];
  agreementsPlanBlocked?: boolean;
  disciplines: { id: string; name: string }[];
  /** Every discipline this center can open; `centerActive` is null while it was never opened here. */
  centerDisciplines: {
    id: string;
    name: string;
    organizationActive: boolean;
    centerActive: boolean | null;
  }[];
  weeklyPending?: boolean;
  weeklyRead?: boolean;
  setup: {
    key: string;
    label: string;
    description?: string;
    complete: boolean | null;
    href?: string;
    action?: string;
    route?: string;
    available?: boolean;
    tab?: "resources" | "availability";
  }[];
}

function StudioListHeader({
  title,
  titleAction,
  extraAction,
  description,
  addLabel,
  addDisabled,
  addVariant,
  onAdd,
}: {
  title: string;
  titleAction?: ReactNode;
  extraAction?: ReactNode;
  description: ReactNode;
  addLabel?: string;
  addDisabled?: boolean;
  addVariant?: "outline";
  onAdd?: () => void;
}) {
  return (
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      <div>
        <div className="flex items-center gap-1">
          <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">{title}</h2>
          {titleAction}
        </div>
        <p className="text-[0.8125rem] leading-normal text-muted-foreground">{description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {extraAction}
        {onAdd && (
          <Button isDisabled={addDisabled} variant={addVariant} size="sm" onPress={onAdd}>
            <PlusIcon />
            {addLabel}
          </Button>
        )}
      </div>
    </CardHeader>
  );
}

// Domain composition only: all controls, tables, tabs and overlays use the installed registry.
// Writes remain unavailable until their canonical read/permission/version context is supplied.
export function StudioView({
  page,
  data,
  section,
  onSectionChange,
  state,
  settingsHref,
  instructorsHref,
  onWorkCalendar,
  onDiscipline,
  organizationHref,
  onDisciplineRetry,
  earningsHref,
  onRetry,
  sectionState = state,
  sectionStale = false,
  canAdd = true,
  roomsAlone = false,
  onRefreshRetry,
  onSectionRetry = onRetry,
  onWeeklyRetry,
  renderEditor,
  availabilityContent,
  editorControl: { selection, onChange: setSelection },
  noticeContent,
  interactionLocked = false,
}: {
  page: StudioPageKey;
  data: StudioViewData;
  onWorkCalendar?: () => void;
  /** Present when this account may open or close a discipline in the center. */
  onDiscipline?: (id: string) => void;
  /** Present when this account may also edit the organization's disciplines. */
  organizationHref?: string;
  /** Present while the disciplines this center has not opened yet are unread. */
  onDisciplineRetry?: () => void;
  section: StudioSection;
  onSectionChange: (section: StudioSection) => void;
  state: "loading" | "ready" | "error";
  settingsHref: string;
  instructorsHref: string;
  earningsHref: string;
  onRetry: () => void;
  /** The open tab reads its own list; without one it follows the page. */
  sectionState?: "loading" | "ready" | "error";
  /** The list on screen is the last verified one; its own refresh failed. */
  sectionStale?: boolean;
  canAdd?: boolean;
  /** The rooms are read although another list of the page failed. */
  roomsAlone?: boolean;
  /** Present while the page keeps lists whose last refresh failed. */
  onRefreshRetry?: () => void;
  onSectionRetry?: () => void;
  onWeeklyRetry: () => void;
  availabilityContent: ReactNode;
  noticeContent?: ReactNode;
  interactionLocked?: boolean;
  editorControl: {
    selection?: StudioSheetSelection;
    onChange: (selection?: StudioSheetSelection) => void;
  };
  renderEditor: (selection: StudioSheetSelection, onClose: () => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const unread = <ReadRetryButton onPress={onRetry} isDisabled={interactionLocked} />;
  const weeklyStatus = data.weeklyPending ? (
    t(($) => $.studio.rowStatus.loading)
  ) : (
    <ReadRetryButton onPress={onWeeklyRetry} isDisabled={interactionLocked} />
  );
  // A value the program leaves out comes from the week's sessions, so only that read can fill it.
  const programFallback = data.weeklyRead ? t(($) => $.studio.rowStatus.unspecified) : weeklyStatus;
  const [filter, setFilter] = useState("all");
  const [personId, setPersonId] = useState("");
  const [setupHidden, setSetupHidden] = useState(false);
  const instructors = data.instructors.filter(
    (item) => filter === "all" || item.active === (filter === "active"),
  );
  const activeRoomCount = data.rooms.filter((room) => room.active).length;
  const addDisabled = state !== "ready" || !canAdd || interactionLocked;
  const closureCopy = {
    instructors: {
      tab: t(($) => $.studio.leave.title),
      title: t(($) => $.studio.leave.title),
      add: t(($) => $.studio.leave.add),
      leave: true,
    },
    rooms: {
      tab: t(($) => $.studio.workDaysAndClosures),
      title: t(($) => $.studio.closures),
      add: t(($) => $.studio.addClosure),
      leave: false,
    },
  }[page];
  const covered = new Set(
    data.agreements.filter((item) => !item.sessionOnly).map((item) => item.instructorId),
  );
  // Leave and agreements share one choice; a person who left the list no longer filters.
  const person = data.instructors.some((item) => item.id === personId) ? personId : "";
  const closures = data.closures.filter((item) => !person || item.personId === person);
  const personFilter = page === "instructors" && (
    <NativeSelect
      className="w-48 max-w-full"
      aria-label={t(($) => $.studio.instructor)}
      value={person}
      disabled={interactionLocked}
      onChange={(event) => setPersonId(event.target.value)}
    >
      <NativeSelectOption value="">{t(($) => $.schedule.allInstructors)}</NativeSelectOption>
      {data.instructors.map((item) => (
        <NativeSelectOption key={item.id} value={item.id}>
          {item.name}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
  const agreementRows = [
    ...data.agreements.map((agreement) => ({
      id: agreement.id,
      personId: agreement.instructorId,
      instructor: agreement.instructor,
      agreement,
      selection: { kind: "agreement", id: agreement.id } as const,
    })),
    // Without the list, nobody may be shown as missing an agreement.
    ...(sectionState === "ready" ? data.instructors : [])
      .filter((item) => item.active && !covered.has(item.id))
      .map((item) => ({
        id: "new-" + item.id,
        personId: item.id,
        instructor: item.name,
        agreement: undefined,
        selection: { kind: "agreement", personId: item.id } as const,
      })),
  ].filter((item) => !person || item.personId === person);
  const completed = data.setup.filter((item) => item.complete === true).length;
  const allComplete = data.setup.length > 0 && completed === data.setup.length;
  const unknown = data.setup.filter((item) => item.complete === null).length;
  const emptyText = (read: typeof state) =>
    read === "loading" ? (
      <span className={lateAppearance}>{t(($) => $.studio.loading)}</span>
    ) : read === "error" ? (
      t(($) => $.studio.readError)
    ) : (
      t(($) => $.studio.empty)
    );
  const empty = emptyText(state);
  const listState = state === "ready" ? sectionState : state;
  const sectionEmpty = emptyText(listState);
  const refreshRetry = onRefreshRetry && (
    <ReadRetryButton onPress={onRefreshRetry} isDisabled={interactionLocked} />
  );
  const sectionRetry =
    state === "ready" && (sectionState === "error" || sectionStale) ? (
      <ReadRetryButton onPress={onSectionRetry} isDisabled={interactionLocked} />
    ) : (
      refreshRetry
    );
  const status = (active: boolean, resource = false) => (
    <Badge variant={active ? "outline" : "secondary"}>
      {resource
        ? active
          ? t(($) => $.studio.open)
          : t(($) => $.studio.closed)
        : active
          ? t(($) => $.studio.active)
          : t(($) => $.studio.inactive)}
    </Badge>
  );
  return (
    <div
      className="studio-view flex min-w-0 w-full flex-col gap-4 text-sm leading-normal"
      aria-busy={state === "loading"}
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.02em]">
            {t(($) => $.studio.pages[page].title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.studio.pages[page].description)}
            {page !== "instructors" && (
              <>
                {" "}
                <AriaLink className="underline underline-offset-2" href={settingsHref}>
                  {t(($) => $.studio.settings)}
                </AriaLink>
                {t(($) => $.studio.settingsSuffix)}
              </>
            )}
          </p>
        </div>
        {page !== "rooms" && (
          <Button isDisabled={addDisabled} onPress={() => setSelection({ kind: "instructor" })}>
            <UserPlusIcon />
            {t(($) => $.studio.addInstructor)}
          </Button>
        )}
      </header>
      {noticeContent}
      {state === "error" && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            {t(($) => $.studio.readError)}
            <Button variant="outline" onPress={onRetry}>
              {t(($) => $.studio.retry)}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {page !== "instructors" && !(setupHidden && allComplete) && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center gap-3">
            <div className="mr-auto">
              <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                {allComplete ? t(($) => $.studio.setupDone) : t(($) => $.studio.setup)}
              </h2>
              <p className="mt-0.5 leading-normal text-muted-foreground">
                {allComplete
                  ? t(($) => $.studio.setupDoneDescription)
                  : t(($) => $.studio.setupDescription)}
              </p>
            </div>
            <span className="text-[0.8125rem] leading-normal text-muted-foreground tabular-nums">
              {data.setup.length ? `${completed} / ${data.setup.length}` : "—"}
              {unknown > 0 && (
                <span className="sr-only">
                  {" "}
                  · {t(($) => $.studio.setupUnknownCount, { count: unknown })}
                </span>
              )}
            </span>
            {allComplete && (
              <Button variant="ghost" size="sm" onPress={() => setSetupHidden(true)}>
                {t(($) => $.studio.hide)}
              </Button>
            )}
          </CardHeader>
          <CardContent>
            <Progress
              aria-label={t(($) => $.studio.setup)}
              isIndeterminate={!data.setup.length}
              valueLabel={t(($) => $.studio.setupProgress, {
                complete: completed,
                total: data.setup.length,
                unknown,
              })}
              value={data.setup.length ? (completed / data.setup.length) * 100 : undefined}
            />
            <ul className="mt-3.5 grid gap-x-6 min-[721px]:grid-cols-2">
              {data.setup.map((item) => (
                <li
                  key={item.key}
                  className="flex min-h-11 items-center gap-2.5 border-t border-border py-2 leading-normal"
                >
                  <Badge
                    aria-hidden="true"
                    variant={item.complete ? "default" : "outline"}
                    className="size-4.5 shrink-0 rounded-full p-0"
                  >
                    {item.complete === true ? <CheckIcon /> : item.complete === null ? "?" : null}
                  </Badge>
                  <span className="mr-auto grid min-w-0">
                    <span
                      className={
                        item.complete ? "font-medium text-muted-foreground" : "font-semibold"
                      }
                    >
                      {item.label}
                    </span>
                    {item.description && (
                      <span className="text-xs leading-normal text-muted-foreground">
                        {item.description}
                      </span>
                    )}
                  </span>
                  {item.complete !== true && item.tab === "availability" && (
                    <LinkButton
                      href={`${instructorsHref}?section=availability`}
                      variant="outline"
                      size="sm"
                      isDisabled={interactionLocked}
                    >
                      {t(($) => $.studio.finishSetup)}
                    </LinkButton>
                  )}
                  {item.complete !== true && item.tab === "resources" && (
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={interactionLocked}
                      onPress={() => {
                        onSectionChange("resources");
                        requestAnimationFrame(() =>
                          document
                            .querySelector<HTMLElement>('[data-studio-tab="resources"]')
                            ?.focus(),
                        );
                      }}
                    >
                      {t(($) => $.studio.setupAdd)}
                    </Button>
                  )}
                  {item.complete !== true && item.href && (
                    <LinkButton
                      href={item.href}
                      variant="outline"
                      size="sm"
                      isDisabled={interactionLocked || item.available === false}
                    >
                      {item.action ?? t(($) => $.studio.finishSetup)}
                    </LinkButton>
                  )}
                  <span className="sr-only">
                    {item.complete === null
                      ? t(($) => $.studio.setupStatusUnknown)
                      : item.complete
                        ? t(($) => $.studio.complete)
                        : t(($) => $.studio.pending)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
      <Tabs
        isDisabled={interactionLocked}
        selectedKey={section}
        onSelectionChange={(key) => {
          const next = studioPageSection(page, key);
          if (!interactionLocked && next) onSectionChange(next);
        }}
        keyboardActivation="manual"
        className="min-w-0 gap-4"
      >
        <div
          className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring"
          tabIndex={interactionLocked ? 0 : undefined}
          role={interactionLocked ? "region" : undefined}
          aria-label={interactionLocked ? t(($) => $.studio.pages[page].sections) : undefined}
        >
          <TabsList
            aria-label={t(($) => $.studio.pages[page].sections)}
            variant="segmented"
            className="rounded-lg max-[640px]:[&_[role=tab]]:px-[5px]!"
          >
            {page !== "rooms" && (
              <TabsTrigger id="instructors">{t(($) => $.studio.instructors)}</TabsTrigger>
            )}
            {page !== "instructors" && (
              <TabsTrigger id="resources" data-studio-tab="resources">
                {t(($) => $.studio.resources)}
              </TabsTrigger>
            )}
            <TabsTrigger id="availability">
              {page === "rooms"
                ? t(($) => $.studio.roomAvailability)
                : t(($) => $.studio.availability)}
            </TabsTrigger>
            <TabsTrigger id="closures">{closureCopy.tab}</TabsTrigger>
            {page !== "rooms" && (
              <TabsTrigger id="agreements">{t(($) => $.studio.agreements)}</TabsTrigger>
            )}
          </TabsList>
        </div>
        {page !== "rooms" && (
          <TabsContent id="instructors">
            <Card className="gap-0 py-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                <div className="flex items-center gap-1">
                  <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                    {t(($) => $.studio.instructors)}
                  </h2>
                  {refreshRetry}
                </div>
                <ToggleGroup
                  variant="segmented"
                  size="segmented"
                  selectionMode="single"
                  disallowEmptySelection
                  selectedKeys={new Set([filter])}
                  aria-label={t(($) => $.studio.status)}
                  onSelectionChange={(keys) => setFilter(String([...keys][0]))}
                >
                  <ToggleGroupItem id="all">{t(($) => $.studio.all)}</ToggleGroupItem>
                  <ToggleGroupItem id="active">{t(($) => $.studio.active)}</ToggleGroupItem>
                  <ToggleGroupItem id="inactive">{t(($) => $.studio.inactive)}</ToggleGroupItem>
                </ToggleGroup>
              </CardHeader>

              <StudioList label={t(($) => $.studio.instructors)}>
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.studio.instructor)}</TableHead>
                  <TableHead>{t(($) => $.studio.classes)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.studio.weeklySessions)}</TableHead>
                  <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
                </TableHeader>
                <TableBody
                  items={instructors}
                  renderEmptyState={() => <StudioListEmpty>{empty}</StudioListEmpty>}
                >
                  {(item) => (
                    <TableRow
                      id={item.id}
                      className={item.active ? undefined : "text-muted-foreground"}
                      onAction={() => setSelection({ kind: "instructor", id: item.id })}
                    >
                      <TableCell>
                        <Button
                          variant="ghost"
                          className="h-auto min-h-0 justify-start gap-2.5 border-0 p-0 text-left whitespace-normal hover:bg-transparent"
                          onPress={() => setSelection({ kind: "instructor", id: item.id })}
                        >
                          <Avatar className="size-6">
                            <AvatarFallback className="text-[0.625rem]">
                              {personInitials(item.name)}
                            </AvatarFallback>
                          </Avatar>
                          <span className="grid min-w-0 leading-[1.3] font-normal">
                            <span>{item.name}</span>
                            {item.email && (
                              <span className="truncate text-xs leading-[1.3] font-normal text-muted-foreground">
                                {item.email}
                              </span>
                            )}
                          </span>
                        </Button>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-x-1 pb-1">
                          {item.classes.length
                            ? item.classes.map((name, index) => (
                                <Badge
                                  key={name + index}
                                  variant="secondary"
                                  className="text-foreground"
                                >
                                  {name}
                                </Badge>
                              ))
                            : item.classesRead
                              ? t(($) => $.studio.rowStatus.noAssignment)
                              : unread}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.weeklySessions ?? weeklyStatus}
                      </TableCell>
                      <TableCell className="last:text-left">{status(item.active)}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </StudioList>

              <CardFooter className="pt-2.5! flex-wrap justify-between gap-x-3 gap-y-2 text-[0.8125rem] leading-normal text-muted-foreground">
                <span>
                  {state === "ready"
                    ? t(($) => $.studio.instructorCount, {
                        count: instructors.length,
                        active: data.instructors.filter((item) => item.active).length,
                      })
                    : empty}
                </span>
                <span>{t(($) => $.studio.editHint)}</span>
              </CardFooter>
            </Card>
          </TabsContent>
        )}
        {page !== "instructors" && (
          <TabsContent id="resources">
            <div className="flex flex-col gap-4">
              <Card className="gap-0 py-0">
                <StudioListHeader
                  title={t(($) => $.studio.classTypes)}
                  titleAction={refreshRetry}
                  description={t(($) => $.studio.classDescription)}
                  addLabel={t(($) => $.studio.addClass)}
                  addDisabled={addDisabled}
                  addVariant="outline"
                  onAdd={() => setSelection({ kind: "class" })}
                />

                <StudioList label={t(($) => $.studio.classTypes)}>
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.studio.lesson)}</TableHead>
                    <TableHead>{t(($) => $.studio.duration)}</TableHead>
                    <TableHead className="text-right">{t(($) => $.studio.capacity)}</TableHead>
                    <TableHead>{t(($) => $.studio.room)}</TableHead>
                    <TableHead>{t(($) => $.studio.instructor)}</TableHead>
                    <TableHead className="text-right">
                      {t(($) => $.studio.weeklySessions)}
                    </TableHead>
                    <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
                  </TableHeader>
                  <TableBody
                    items={data.classes}
                    renderEmptyState={() => <StudioListEmpty>{empty}</StudioListEmpty>}
                  >
                    {(item) => (
                      <TableRow
                        id={item.id}
                        onAction={() => setSelection({ kind: "class", id: item.id })}
                      >
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-auto min-h-0 justify-start border-0 p-0 text-left text-sm leading-normal font-normal whitespace-normal hover:bg-transparent"
                            onPress={() => setSelection({ kind: "class", id: item.id })}
                          >
                            {item.name}
                          </Button>
                          <span className="block text-xs text-muted-foreground">
                            {item.discipline ?? t(($) => $.studio.unavailableDiscipline)}
                          </span>
                        </TableCell>
                        <TableCell>
                          {item.durations
                            .map((count) => t(($) => $.studio.minutes, { count }))
                            .join(", ") ||
                            (item.hasProgram
                              ? programFallback
                              : t(($) => $.studio.rowStatus.noProgram))}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {item.capacities.join(", ") ||
                            (item.hasProgram
                              ? programFallback
                              : t(($) => $.studio.rowStatus.noProgram))}
                        </TableCell>
                        <TableCell>
                          {item.room ??
                            (item.hasProgram
                              ? programFallback
                              : t(($) => $.studio.rowStatus.noRoom))}
                        </TableCell>
                        <TableCell>
                          {item.instructor ??
                            (item.instructorsRead
                              ? t(($) => $.studio.rowStatus.noAssignment)
                              : weeklyStatus)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {item.weeklySessions ?? weeklyStatus}
                        </TableCell>
                        <TableCell className="last:text-left">
                          {status(item.active, true)}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </StudioList>

                <CardFooter className="pt-2.5! text-[0.8125rem] leading-normal text-muted-foreground">
                  {t(($) => $.studio.editHint)}
                </CardFooter>
              </Card>
              <Card className="gap-0 py-0">
                <StudioListHeader
                  title={t(($) => $.studio.rooms)}
                  titleAction={refreshRetry}
                  description={
                    <>
                      {data.roomLimit === null
                        ? t(($) => $.studio.roomCount, { count: activeRoomCount })
                        : t(($) => $.studio.roomUsageCount, {
                            count: activeRoomCount,
                            limit: data.roomLimit,
                          })}
                      {data.roomsUnlimited === true && <> · {t(($) => $.studio.roomsUnlimited)}</>}
                    </>
                  }
                  addLabel={t(($) => $.studio.addRoom)}
                  addDisabled={roomsAlone ? interactionLocked : addDisabled}
                  addVariant="outline"
                  onAdd={() => setSelection({ kind: "room" })}
                />

                <StudioList label={t(($) => $.studio.rooms)}>
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.studio.room)}</TableHead>
                    <TableHead className="text-right">{t(($) => $.studio.capacity)}</TableHead>
                    <TableHead>{t(($) => $.studio.classes)}</TableHead>
                    <TableHead className="text-right">
                      {t(($) => $.studio.plannedOperations)}
                    </TableHead>
                    <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
                  </TableHeader>
                  <TableBody
                    items={data.rooms}
                    renderEmptyState={() => (
                      <StudioListEmpty>{roomsAlone ? emptyText("ready") : empty}</StudioListEmpty>
                    )}
                  >
                    {(item) => (
                      <TableRow
                        id={item.id}
                        onAction={() => setSelection({ kind: "room", id: item.id })}
                      >
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-auto min-h-0 justify-start border-0 p-0 text-left text-sm leading-normal font-normal whitespace-normal hover:bg-transparent"
                            onPress={() => setSelection({ kind: "room", id: item.id })}
                          >
                            {item.name}
                          </Button>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {item.capacity ?? t(($) => $.studio.rowStatus.unspecified)}
                        </TableCell>
                        <TableCell>
                          {item.classes.join(", ") ||
                            (data.weeklyRead
                              ? t(($) => $.studio.rowStatus.noLesson)
                              : weeklyStatus)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {item.effects?.count ?? unread}
                        </TableCell>
                        <TableCell className="last:text-left">
                          {status(item.active, true)}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </StudioList>
                <CardFooter className="pt-2.5! text-[0.8125rem] leading-normal text-muted-foreground">
                  {t(($) => $.settings.roomHint)}
                </CardFooter>
              </Card>
              <Card className="gap-0 py-0">
                <StudioListHeader
                  title={t(($) => $.settings.disciplines)}
                  titleAction={
                    onDisciplineRetry ? (
                      <ReadRetryButton onPress={onDisciplineRetry} isDisabled={interactionLocked} />
                    ) : (
                      refreshRetry
                    )
                  }
                  description={
                    <>
                      {t(($) => $.studio.centerDisciplines.description)}
                      {organizationHref && (
                        <>
                          {" "}
                          <AriaLink
                            className="underline underline-offset-2"
                            href={organizationHref}
                          >
                            {t(($) => $.studio.centerDisciplines.organizationLink)}
                          </AriaLink>
                        </>
                      )}
                    </>
                  }
                />
                <StudioList label={t(($) => $.settings.disciplines)}>
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.settings.columns.name)}</TableHead>
                    <TableHead>{t(($) => $.settings.columns.centerState)}</TableHead>
                    <TableHead className="last:text-left">
                      {t(($) => $.settings.columns.organizationState)}
                    </TableHead>
                  </TableHeader>
                  <TableBody
                    items={data.centerDisciplines}
                    renderEmptyState={() => <StudioListEmpty>{empty}</StudioListEmpty>}
                  >
                    {(item) => {
                      const open =
                        onDiscipline && item.organizationActive && !addDisabled
                          ? () => onDiscipline(item.id)
                          : undefined;
                      return (
                        <TableRow id={item.id} onAction={open}>
                          <TableCell>
                            {open ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                className="h-auto min-h-0 justify-start border-0 p-0 text-left text-sm leading-normal font-normal whitespace-normal hover:bg-transparent"
                                onPress={open}
                              >
                                {item.name}
                              </Button>
                            ) : (
                              item.name
                            )}
                            {onDiscipline && !item.organizationActive && (
                              <span className="block text-xs text-muted-foreground">
                                {t(($) => $.settings.disciplineStatus.masterInactive)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            {item.centerActive === null
                              ? t(($) => $.settings.disciplineStatus.notInCenterList)
                              : status(item.centerActive, true)}
                          </TableCell>
                          <TableCell className="last:text-left">
                            {status(item.organizationActive, true)}
                          </TableCell>
                        </TableRow>
                      );
                    }}
                  </TableBody>
                </StudioList>
                {onDiscipline && (
                  <CardFooter className="pt-2.5! text-[0.8125rem] leading-normal text-muted-foreground">
                    {t(($) => $.studio.editHint)}
                  </CardFooter>
                )}
              </Card>
            </div>
          </TabsContent>
        )}
        <TabsContent id="availability">{availabilityContent}</TabsContent>
        <TabsContent id="closures">
          <Card className="gap-0 py-0">
            <StudioListHeader
              title={closureCopy.title}
              titleAction={sectionRetry}
              description={t(($) => $.studio.closuresDescription)}
              addLabel={closureCopy.add}
              addDisabled={addDisabled || listState !== "ready" || sectionStale}
              extraAction={
                <>
                  {personFilter}
                  {onWorkCalendar && (
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={addDisabled}
                      onPress={onWorkCalendar}
                    >
                      {t(($) => $.workCalendar.title)}
                    </Button>
                  )}
                </>
              }
              onAdd={() => setSelection({ kind: "closure", leave: closureCopy.leave })}
            />

            <StudioList label={closureCopy.title}>
              <TableHeader>
                <TableHead isRowHeader>{t(($) => $.studio.period)}</TableHead>
                <TableHead>{t(($) => $.studio.scope)}</TableHead>
                <TableHead>{t(($) => $.studio.reason)}</TableHead>
                <TableHead className="text-right">{t(($) => $.studio.affectedSessions)}</TableHead>
                <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
              </TableHeader>
              <TableBody
                items={closures}
                renderEmptyState={() => <StudioListEmpty>{sectionEmpty}</StudioListEmpty>}
              >
                {(item) => (
                  <TableRow
                    id={item.id}
                    onAction={() => setSelection({ kind: "closure", id: item.id })}
                  >
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-auto min-h-0 justify-start border-0 p-0 text-left text-sm leading-normal font-normal whitespace-normal hover:bg-transparent"
                        onPress={() => setSelection({ kind: "closure", id: item.id })}
                      >
                        {item.period}
                      </Button>
                    </TableCell>
                    <TableCell>{item.scope}</TableCell>
                    <TableCell>{item.reason}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.affectedSessions ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={item.past || item.cancelled ? "secondary" : "outline"}>
                        {item.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </StudioList>

            <CardFooter className="pt-2.5! flex-wrap justify-between gap-x-3 gap-y-2 text-[0.8125rem] leading-normal text-muted-foreground">
              <span>
                {listState === "ready"
                  ? t(
                      ($) =>
                        page === "instructors" ? $.studio.leave.count : $.studio.closureCount,
                      {
                        count: closures.filter((item) => !item.past && !item.cancelled).length,
                        past: closures.filter((item) => item.past && !item.cancelled).length,
                      },
                    )
                  : sectionEmpty}
              </span>
              <span>{t(($) => $.studio.detailHint)}</span>
            </CardFooter>
          </Card>
        </TabsContent>
        {page !== "rooms" && (
          <TabsContent id="agreements">
            <Card className="gap-0">
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <div className="flex items-center gap-1">
                    <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                      {t(($) => $.studio.agreementsTitle)}
                    </h2>
                    {sectionRetry}
                  </div>
                  {!data.agreementsPlanBlocked && personFilter}
                </div>
                {!data.agreementsPlanBlocked && (
                  <p className="leading-normal text-muted-foreground">
                    {t(($) => $.studio.agreementsDescription)}{" "}
                    <AriaLink href={earningsHref} className="underline underline-offset-2">
                      {t(($) => $.studio.earnings)}
                    </AriaLink>
                    {t(($) => $.studio.settingsSuffix)}
                  </p>
                )}
              </CardHeader>

              {data.agreementsPlanBlocked ? (
                <Alert>
                  <AlertDescription>{t(($) => $.studio.agreementsPlanBlocked)}</AlertDescription>
                </Alert>
              ) : (
                <StudioList label={t(($) => $.studio.agreementsTitle)}>
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.studio.instructor)}</TableHead>
                    <TableHead>{t(($) => $.studio.model)}</TableHead>
                    <TableHead>{t(($) => $.studio.fee)}</TableHead>
                    <TableHead>{t(($) => $.studio.effective)}</TableHead>
                    <TableHead>{t(($) => $.studio.version)}</TableHead>
                    <TableHead>{t(($) => $.studio.weeklyEstimate)}</TableHead>
                  </TableHeader>
                  <TableBody
                    items={agreementRows}
                    renderEmptyState={() => <StudioListEmpty>{sectionEmpty}</StudioListEmpty>}
                  >
                    {(item) => (
                      <TableRow id={item.id} onAction={() => setSelection(item.selection)}>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-auto min-h-0 justify-start border-0 p-0 text-left text-sm leading-normal font-normal whitespace-normal hover:bg-transparent"
                            onPress={() => setSelection(item.selection)}
                          >
                            <span className="grid text-left leading-[1.3] whitespace-nowrap">
                              <span>{item.instructor}</span>
                              <span className="text-xs leading-[1.3] text-muted-foreground">
                                {item.instructor.trim().split(/\s+/).length > 1
                                  ? `${item.instructor.trim().split(/\s+/)[0]} ${item.instructor.trim().split(/\s+/).at(-1)?.[0] ?? ""}.`
                                  : item.instructor}
                              </span>
                            </span>
                          </Button>
                        </TableCell>
                        <TableCell>
                          {item.agreement?.model ?? t(($) => $.studio.agreementMissing)}
                        </TableCell>
                        <TableCell>{item.agreement?.fee ?? "—"}</TableCell>
                        <TableCell>{item.agreement?.effective ?? "—"}</TableCell>
                        <TableCell>
                          {item.agreement ? "v" + item.agreement.version : "—"}
                          {item.agreement?.sessionOnly && (
                            <span className="block text-xs text-muted-foreground">
                              {t(($) => $.studio.agreementSessionOnly)}
                            </span>
                          )}
                          {item.agreement?.documentStatus && (
                            <span className="block text-xs text-muted-foreground">
                              {t(
                                ($) =>
                                  $.studio.agreementDocumentStatus[item.agreement!.documentStatus!],
                              )}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>{item.agreement?.weeklyEstimate ?? "—"}</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </StudioList>
              )}

              <CardFooter className="pt-2.5! flex-wrap justify-between gap-3">
                {!data.agreementsPlanBlocked && (
                  <span className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {t(($) => $.studio.newVersionHint)}
                  </span>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={
                    listState !== "ready" ||
                    sectionStale ||
                    !canAdd ||
                    interactionLocked ||
                    data.agreementsPlanBlocked
                  }
                  onPress={() => setSelection({ kind: "agreement" })}
                >
                  {t(($) => $.studio.prepareAgreement)}
                </Button>
              </CardFooter>
            </Card>
          </TabsContent>
        )}
      </Tabs>
      {selection && renderEditor(selection, () => setSelection(undefined))}
    </div>
  );
}
