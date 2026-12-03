import { z } from "zod";
import { getTemporal } from "@/lib/temporal";

export type LeadActivityAction = "add" | "complete" | "reschedule";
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
