import type { TFunction } from "i18next";
import { z } from "zod";
import type { SchedulePanelMode } from "./schedule-session-sheet";

const sessionDraft = z.object({
  date: z.string(),
  time: z.string(),
  duration: z.string(),
  capacity: z.string(),
  leader: z.string(),
  follower: z.string(),
  roomId: z.string(),
  instructorId: z.string(),
  scope: z.enum(["single", "this_and_future"]),
  reason: z.string(),
  note: z.string(),
  notify: z.boolean(),
  replacement: z.boolean(),
  replacementDate: z.string(),
  replacementTime: z.string(),
  replacementRoomId: z.string(),
  replacementOffset: z.string().optional(),
  offset: z.string(),
  selectedPeople: z.array(z.string()),
  addPersonId: z.string(),
});

export function schedulePanelSchema(
  mode: SchedulePanelMode,
  cancelled: boolean,
  offsets: readonly string[],
  partnerLimits: boolean,
  t: TFunction,
) {
  const required = t(($) => $.schedule.fieldErrors.required);
  const date = z.iso.date({ error: t(($) => $.schedule.fieldErrors.date) });
  const time = z.iso.time({ error: t(($) => $.schedule.fieldErrors.time) });
  const integer = (minimum: number, error: string) =>
    z
      .string()
      .refine(
        (value) =>
          /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) >= minimum,
        error,
      );
  const reason = z.string().trim().min(1, required);
  const source = z.uuid({ error: required });
  const offset = z.string().refine((value) => offsets.includes(value), required);
  const edit = z.object({
    date,
    time,
    duration: integer(
      1,
      t(($) => $.schedule.fieldErrors.duration),
    ),
    capacity: integer(
      0,
      t(($) => $.schedule.fieldErrors.capacity),
    ),
    roomId: source,
    reason,
    ...(offsets.length ? { offset } : {}),
  });
  const limit = integer(
    0,
    t(($) => $.schedule.categoryCapacityInvalid),
  );
  const instructor = z.object({ instructorId: source, reason });
  const cancel = z.object(cancelled ? {} : { reason });
  const otherReason = t(($) => $.schedule.cancelReasons.other);
  const replacement = z.object({
    replacementDate: date,
    replacementTime: time,
    replacementRoomId: source,
    ...(offsets.length ? { replacementOffset: offset } : {}),
  });

  return z.object({
    draft: sessionDraft.superRefine((draft, context) => {
      const fields =
        mode === "edit"
          ? edit
          : mode === "instructor"
            ? instructor
            : mode === "cancel"
              ? cancel
              : null;
      const results = [
        fields?.safeParse(draft),
        mode === "edit" && (partnerLimits || draft.leader || draft.follower)
          ? z.object({ leader: limit, follower: limit }).safeParse(draft)
          : undefined,
        mode === "cancel" && draft.replacement ? replacement.safeParse(draft) : undefined,
        (mode === "instructor" || (mode === "cancel" && !cancelled)) && draft.reason === otherReason
          ? z.object({ note: reason }).safeParse(draft)
          : undefined,
      ];
      for (const result of results) {
        if (!result || result.success) continue;
        for (const { path, message } of result.error.issues) {
          context.addIssue({ code: "custom", path: [...path], message });
        }
      }
    }),
  });
}
