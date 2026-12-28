import { z } from "zod";
import { getTemporal } from "@/lib/temporal";
import {
  scheduleOffsetDisplayChoices,
  scheduleTimeChoices,
  ScheduleTimeError,
} from "../schedule/schedule-time";

export type LeadActivityAction = "add" | "complete" | "reschedule";
/** Who the current person is for the center's leads; the server repeats every check. */
export interface LeadAccess {
  manages: boolean;
  /** Set for staff: saving an unassigned lead makes this person its assignee. */
  claimant?: string;
  /** Own and unassigned leads can be worked on; another person's lead is only read. */
  canWork: (assignedTo: string | null | undefined) => boolean;
  canCreatePerson: boolean;
  canConvert: boolean;
}
export type LeadMode = "edit" | "stage" | "activity" | "offer" | "confirm" | "convert";
export const leadDraftSchema = z.object({
  source: z.string(),
  interest: z.string(),
  assignedTo: z.string(),
  stageKey: z.string(),
  tagKeys: z.array(z.string()),
  lossReason: z.string(),
  kind: z.enum(["contact", "followup", "outcome"]),
  note: z.string(),
  due: z.string(),
  dueOffset: z.string(),
  outcome: z.string(),
  productVersionId: z.string(),
  sessionId: z.string(),
  offerId: z.string(),
  reviewed: z.boolean(),
});
export type LeadDraft = z.infer<typeof leadDraftSchema>;
export const emptyLeadDraft: LeadDraft = {
  source: "manual",
  interest: "",
  assignedTo: "",
  stageKey: "",
  tagKeys: [],
  lossReason: "",
  kind: "contact",
  note: "",
  due: "",
  dueOffset: "",
  outcome: "",
  productVersionId: "",
  sessionId: "",
  offerId: "",
  reviewed: false,
};

export async function resolveLeadActivityDue(timezone: string, due: string, dueOffset: string) {
  const [day, time] = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
    .parse(due)
    .split("T");
  const choices = await scheduleTimeChoices(timezone, day, time);
  const selected = choices.offsets.length
    ? [choices.earlier, choices.later].find((value) => value.offset === dueOffset)
    : choices.earlier;
  if (!selected)
    throw new ScheduleTimeError("SCHEDULE_TIME_AMBIGUOUS", [
      {
        date: day,
        choices: scheduleOffsetDisplayChoices(choices.offsets, time),
      },
    ]);
  return selected.toInstant().toString();
}

export async function followupDateDraft(
  instant: string | null,
  timezone: string,
  reschedule: boolean,
): Promise<Pick<LeadDraft, "due" | "dueOffset">> {
  if (!instant) return { due: "", dueOffset: "" };
  const T = await getTemporal();
  const existing = T.Instant.from(instant).toZonedDateTimeISO(timezone);
  if (!reschedule)
    return {
      due: existing.toPlainDateTime().toString({ smallestUnit: "minute" }),
      dueOffset: existing.offset,
    };
  const afterExisting = existing.toPlainDate().add({ days: 1 });
  const tomorrow = T.Instant.fromEpochMilliseconds(Date.now())
    .toZonedDateTimeISO(timezone)
    .toPlainDate()
    .add({ days: 1 });
  const day = T.PlainDate.compare(afterExisting, tomorrow) < 0 ? tomorrow : afterExisting;
  return {
    due: day.toPlainDateTime(existing.toPlainTime()).toString({ smallestUnit: "minute" }),
    dueOffset: "",
  };
}
