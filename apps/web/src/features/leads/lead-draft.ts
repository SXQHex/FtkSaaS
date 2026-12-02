import { z } from "zod";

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
