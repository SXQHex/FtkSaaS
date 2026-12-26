import { StudioList } from "../../components/studio-list";
import { Link as AriaLink } from "react-aria-components";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CheckIcon, PlusIcon, UserPlusIcon } from "lucide-react";
import { Button, LinkButton } from "@ftksaas/ui/components/button";
import { Card, CardHeader, CardContent, CardFooter } from "@ftksaas/ui/components/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@ftksaas/ui/components/tabs";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from "@ftksaas/ui/components/table";
import { ToggleGroup, ToggleGroupItem } from "@ftksaas/ui/components/toggle-group";
import { Avatar, AvatarFallback } from "@ftksaas/ui/components/avatar";
import { Badge } from "@ftksaas/ui/components/badge";
import { Checkbox } from "@ftksaas/ui/components/checkbox";
import { Progress } from "@ftksaas/ui/components/progress";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { StudioSheets, type StudioSheetSelection } from "./studio-sheets";
import { AvailabilityPanel, type AvailabilityDraft } from "./availability-panel";
import { studioSection, type StudioSection } from "./studio-section";

export interface StudioInstructor {
  id: string;
  name: string;
  email: string | null;
  active: boolean;
  classes: string[];
  weeklySessions: number | null;
  classIds: string[];
}
export interface StudioRoom {
  id: string;
  name: string;
  capacity: number | null;
  usage: string | null;
  active: boolean;
  classes: string[];
}
export interface StudioClass {
  id: string;
  name: string;
  duration: number | null;
  capacity: number | null;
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
  compatibility: { classId: string; roomId: string; allowed: boolean; writable: boolean }[];
  availability: Record<string, AvailabilityDraft>;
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

// Domain composition only: all controls, tables, tabs and overlays use the installed registry.
// Writes remain unavailable until their canonical read/permission/version context is supplied.
export function StudioView({
  data,
  section,
  onSectionChange,
  state,
  settingsHref,
  earningsHref,
  onRetry,
  renderEditor,
  availabilityContent,
  editorControl,
  noticeContent,
  interactionLocked = false,
}: {
  data: StudioViewData;
  section: StudioSection;
  onSectionChange: (section: StudioSection) => void;
  state: "loading" | "ready" | "error";
  settingsHref: string;
  earningsHref: string;
  onRetry: () => void;
  availabilityContent?: ReactNode;
  noticeContent?: ReactNode;
  interactionLocked?: boolean;
  editorControl?: {
    selection?: StudioSheetSelection;
    onChange: (selection?: StudioSheetSelection) => void;
  };
  renderEditor?: (selection: StudioSheetSelection, onClose: () => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState("all");
  const [setupHidden, setSetupHidden] = useState(false);
  const [localSelection, setLocalSelection] = useState<StudioSheetSelection>();
  const selection = editorControl ? editorControl.selection : localSelection;
  const setSelection = editorControl ? editorControl.onChange : setLocalSelection;
  const [compatibility, setCompatibility] = useState<Record<string, boolean>>({});
  const instructors = data.instructors.filter(
    (item) => filter === "all" || item.active === (filter === "active"),
  );
  const covered = new Set(data.agreements.map((item) => item.instructorId));
  const agreementRows = [
    ...data.agreements.map((agreement) => ({
      id: agreement.id,
      instructor: agreement.instructor,
      agreement,
      selection: { kind: "agreement", id: agreement.id } as const,
    })),
    ...data.instructors
      .filter((item) => item.active && !covered.has(item.id))
      .map((item) => ({
        id: "new-" + item.id,
        instructor: item.name,
        agreement: undefined,
        selection: { kind: "agreement", personId: item.id } as const,
      })),
  ];
  const completed = data.setup.filter((item) => item.complete === true).length;
  const allComplete = data.setup.length > 0 && completed === data.setup.length;
  const unknown = data.setup.filter((item) => item.complete === null).length;
  const empty =
    state === "loading"
      ? t(($) => $.studio.loading)
      : state === "error"
        ? t(($) => $.studio.readError)
        : t(($) => $.studio.empty);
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
            {t(($) => $.studio.title)}
          </h1>
          <p className="mt-1 text-sm leading-normal text-muted-foreground">
            {t(($) => $.studio.description)}{" "}
            <AriaLink className="underline underline-offset-2" href={settingsHref}>
              {t(($) => $.studio.settings)}
            </AriaLink>
            {t(($) => $.studio.settingsSuffix)}
          </p>
        </div>
        <Button
          isDisabled={state !== "ready" || interactionLocked}
          onPress={() => setSelection({ kind: "instructor" })}
        >
          <UserPlusIcon />
          {t(($) => $.studio.addInstructor)}
        </Button>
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
      {!(setupHidden && allComplete) && (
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
                  {item.complete !== true && item.tab && (
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={interactionLocked}
                      onPress={() => {
                        const tab = item.tab!;
                        onSectionChange(tab);
                        requestAnimationFrame(() =>
                          document
                            .querySelector<HTMLElement>(`[data-studio-tab="${tab}"]`)
                            ?.focus(),
                        );
                      }}
                    >
                      {item.tab === "resources"
                        ? t(($) => $.studio.setupAdd)
                        : t(($) => $.studio.finishSetup)}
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
          const next = studioSection.safeParse(key).data;
          if (!interactionLocked && next) onSectionChange(next);
        }}
        keyboardActivation="manual"
        className="min-w-0 gap-4"
      >
        <div
          className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring"
          tabIndex={interactionLocked ? 0 : undefined}
          role={interactionLocked ? "region" : undefined}
          aria-label={interactionLocked ? t(($) => $.studio.sections) : undefined}
        >
          <TabsList
            aria-label={t(($) => $.studio.sections)}
            variant="segmented"
            className="rounded-lg max-[640px]:[&_[role=tab]]:px-[5px]!"
          >
            <TabsTrigger id="instructors">{t(($) => $.studio.instructors)}</TabsTrigger>
            <TabsTrigger id="resources" data-studio-tab="resources">
              {t(($) => $.studio.resources)}
            </TabsTrigger>
            <TabsTrigger id="availability" data-studio-tab="availability">
              {t(($) => $.studio.availability)}
            </TabsTrigger>
            <TabsTrigger id="closures">{t(($) => $.studio.closures)}</TabsTrigger>
            <TabsTrigger id="agreements">{t(($) => $.studio.agreements)}</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent id="instructors">
          <Card className="gap-0 py-0">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
              <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                {t(($) => $.studio.instructors)}
              </h2>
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
              <TableBody items={instructors} renderEmptyState={() => empty}>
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
                            {item.name
                              .trim()
                              .split(/\s+/)
                              .slice(0, 2)
                              .map((part) => part[0])
                              .join("")
                              .toLocaleUpperCase("tr")}
                          </AvatarFallback>
                        </Avatar>
                        <span className="grid min-w-0 leading-[1.3] font-normal">
                          <span>{item.name}</span>
                          <span className="truncate text-xs leading-[1.3] font-normal text-muted-foreground">
                            {item.email ?? "—"}
                          </span>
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
                          : "—"}
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {item.weeklySessions ?? "—"}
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
        <TabsContent id="resources">
          <div className="flex flex-col gap-4">
            <Card className="gap-0 py-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                <div>
                  <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                    {t(($) => $.studio.classTypes)}
                  </h2>
                  <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {t(($) => $.studio.classDescription)}
                  </p>
                </div>
                <Button
                  isDisabled={state !== "ready" || interactionLocked}
                  variant="outline"
                  size="sm"
                  onPress={() => setSelection({ kind: "class" })}
                >
                  <PlusIcon />
                  {t(($) => $.studio.addClass)}
                </Button>
              </CardHeader>

              <StudioList label={t(($) => $.studio.classTypes)}>
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.studio.lesson)}</TableHead>
                  <TableHead>{t(($) => $.studio.duration)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.studio.capacity)}</TableHead>
                  <TableHead>{t(($) => $.studio.room)}</TableHead>
                  <TableHead>{t(($) => $.studio.instructor)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.studio.weeklySessions)}</TableHead>
                  <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
                </TableHeader>
                <TableBody items={data.classes} renderEmptyState={() => empty}>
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
                      </TableCell>
                      <TableCell>
                        {item.duration === null
                          ? "—"
                          : t(($) => $.studio.minutes, { count: item.duration })}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.capacity ?? "—"}
                      </TableCell>
                      <TableCell>{item.room ?? "—"}</TableCell>
                      <TableCell>{item.instructor ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.weeklySessions ?? "—"}
                      </TableCell>
                      <TableCell className="last:text-left">{status(item.active, true)}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </StudioList>

              <CardFooter className="pt-2.5! text-[0.8125rem] leading-normal text-muted-foreground">
                {t(($) => $.studio.editHint)}
              </CardFooter>
            </Card>
            <Card className="gap-0 py-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
                <div>
                  <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                    {t(($) => $.studio.rooms)}
                  </h2>
                  <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                    {data.roomLimit === null
                      ? t(($) => $.studio.roomCount, {
                          count: data.rooms.filter((item) => item.active).length,
                        })
                      : t(($) => $.studio.roomUsageCount, {
                          count: data.rooms.filter((item) => item.active).length,
                          limit: data.roomLimit,
                        })}
                    {data.roomsUnlimited === true && <> · {t(($) => $.studio.roomsUnlimited)}</>}
                  </p>
                </div>
                <Button
                  isDisabled={state !== "ready" || interactionLocked}
                  variant="outline"
                  size="sm"
                  onPress={() => setSelection({ kind: "room" })}
                >
                  <PlusIcon />
                  {t(($) => $.studio.addRoom)}
                </Button>
              </CardHeader>

              <StudioList label={t(($) => $.studio.rooms)}>
                <TableHeader>
                  <TableHead isRowHeader>{t(($) => $.studio.room)}</TableHead>
                  <TableHead>{t(($) => $.studio.usage)}</TableHead>
                  <TableHead className="text-right">{t(($) => $.studio.capacity)}</TableHead>
                  <TableHead>{t(($) => $.studio.classes)}</TableHead>
                  <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
                </TableHeader>
                <TableBody items={data.rooms} renderEmptyState={() => empty}>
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
                      <TableCell>{item.usage ?? "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {item.capacity ?? "—"}
                      </TableCell>
                      <TableCell>{item.classes.join(", ") || "—"}</TableCell>
                      <TableCell className="last:text-left">{status(item.active, true)}</TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </StudioList>
            </Card>
            <Card>
              <CardHeader>
                <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                  {t(($) => $.studio.compatibility)}
                </h2>
                <p className="leading-normal text-muted-foreground">
                  {t(($) => $.studio.compatibilityDescription)}
                </p>
              </CardHeader>
              <CardContent>
                <Table
                  aria-label={t(($) => $.studio.compatibility)}
                  scrollRegionLabel={t(($) => $.studio.compatibility)}
                  className="min-w-[34rem] leading-normal [&_th]:leading-normal [&_tr:hover]:bg-transparent"
                >
                  <TableHeader>
                    <TableHead isRowHeader>{t(($) => $.studio.lesson)}</TableHead>
                    {data.rooms.map((room) => (
                      <TableHead key={room.id} className="w-[17%] text-center last:text-center">
                        <span className="grid gap-1">
                          <span>{room.name}</span>
                          <span className="text-xs leading-normal font-normal">
                            {room.capacity === null
                              ? "—"
                              : t(($) => $.studio.peopleCount, { count: room.capacity })}
                          </span>
                        </span>
                      </TableHead>
                    ))}
                  </TableHeader>
                  <TableBody items={data.classes} renderEmptyState={() => empty}>
                    {(item) => (
                      <TableRow id={item.id}>
                        <TableCell>
                          <span className="grid gap-1">
                            <span>{item.name}</span>
                            <span className="text-xs text-muted-foreground">
                              {item.capacity === null
                                ? "—"
                                : t(($) => $.studio.peopleCount, { count: item.capacity })}
                            </span>
                          </span>
                        </TableCell>
                        {data.rooms.map((room) => {
                          const pair = data.compatibility.find(
                            (entry) => entry.classId === item.id && entry.roomId === room.id,
                          );
                          const key = `${item.id}:${room.id}`;
                          return (
                            <TableCell key={room.id} className="text-center last:text-center">
                              {pair ? (
                                <Checkbox
                                  className="mx-auto"
                                  aria-label={`${item.name}, ${room.name}`}
                                  isDisabled={
                                    !pair?.writable ||
                                    (item.capacity !== null &&
                                      room.capacity !== null &&
                                      item.capacity > room.capacity)
                                  }
                                  isSelected={compatibility[key] ?? pair?.allowed ?? false}
                                  onChange={(value) =>
                                    setCompatibility((current) => ({ ...current, [key]: value }))
                                  }
                                />
                              ) : (
                                "—"
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
              <CardFooter className="pt-2.5! flex-wrap justify-between gap-3">
                <span className="text-[0.8125rem] leading-normal text-muted-foreground">
                  {Object.keys(compatibility).length
                    ? t(($) => $.studio.unsaved)
                    : t(($) => $.studio.unchanged)}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    isDisabled={!Object.keys(compatibility).length}
                    onPress={() => setCompatibility({})}
                  >
                    {t(($) => $.studio.undo)}
                  </Button>
                  <Button size="sm" isDisabled>
                    {t(($) => $.studio.save)}
                  </Button>
                </div>
              </CardFooter>
            </Card>
          </div>
        </TabsContent>
        <TabsContent id="availability">
          {availabilityContent ?? (
            <AvailabilityPanel
              instructors={data.instructors}
              rooms={data.rooms}
              initialByInstructor={data.availability}
            />
          )}
        </TabsContent>
        <TabsContent id="closures">
          <Card className="gap-0 py-0">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
              <div>
                <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                  {t(($) => $.studio.closuresTitle)}
                </h2>
                <p className="text-[0.8125rem] leading-normal text-muted-foreground">
                  {t(($) => $.studio.closuresDescription)}
                </p>
              </div>
              <Button
                isDisabled={state !== "ready" || interactionLocked}
                size="sm"
                onPress={() => setSelection({ kind: "closure" })}
              >
                <PlusIcon />
                {t(($) => $.studio.addClosure)}
              </Button>
            </CardHeader>

            <StudioList label={t(($) => $.studio.closuresTitle)}>
              <TableHeader>
                <TableHead isRowHeader>{t(($) => $.studio.period)}</TableHead>
                <TableHead>{t(($) => $.studio.scope)}</TableHead>
                <TableHead>{t(($) => $.studio.reason)}</TableHead>
                <TableHead className="text-right">{t(($) => $.studio.affectedSessions)}</TableHead>
                <TableHead className="last:text-left">{t(($) => $.studio.status)}</TableHead>
              </TableHeader>
              <TableBody items={data.closures} renderEmptyState={() => empty}>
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
                {state === "ready"
                  ? t(($) => $.studio.closureCount, {
                      count: data.closures.filter((item) => !item.past && !item.cancelled).length,
                      past: data.closures.filter((item) => item.past && !item.cancelled).length,
                    })
                  : empty}
              </span>
              <span>{t(($) => $.studio.detailHint)}</span>
            </CardFooter>
          </Card>
        </TabsContent>
        <TabsContent id="agreements">
          <Card className="gap-0">
            <CardHeader>
              <h2 className="text-base leading-[1.4] font-semibold tracking-[-0.01em]">
                {t(($) => $.studio.agreementsTitle)}
              </h2>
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
                <TableBody items={agreementRows} renderEmptyState={() => empty}>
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
                      <TableCell>{item.agreement ? "v" + item.agreement.version : "—"}</TableCell>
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
                isDisabled={state !== "ready" || interactionLocked || data.agreementsPlanBlocked}
                onPress={() => setSelection({ kind: "agreement" })}
              >
                {t(($) => $.studio.prepareAgreement)}
              </Button>
            </CardFooter>
          </Card>
        </TabsContent>
      </Tabs>
      {selection && renderEditor ? (
        renderEditor(selection, () => setSelection(undefined))
      ) : (
        <StudioSheets selection={selection} onClose={() => setSelection(undefined)} data={data} />
      )}
    </div>
  );
}
