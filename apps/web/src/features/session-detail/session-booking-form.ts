import { bookingCategories } from "@/lib/booking-categories";
import { useForm, useStore } from "@tanstack/react-form";
import { z } from "zod";
import type { SessionBookingDraft } from "./session-detail-panels";

const initialDraft: SessionBookingDraft = {
  query: "",
  personId: "",
  saleId: "",
  mode: "flexible",
  category: "",
  override: false,
  reason: "",
  reviewed: false,
};

const reviewedSelection = z.object({
  query: z.string(),
  personId: z.uuid(),
  category: z.enum(["", ...bookingCategories]),
  reviewed: z.literal(true),
});

const reservation = reviewedSelection
  .extend({
    saleId: z.uuid(),
    mode: z.enum(["flexible", "priority"]),
    override: z.boolean(),
    reason: z.string(),
  })
  .refine(({ override, reason }) => !override || reason.trim().length > 0, { path: ["reason"] });

const waitlist = reviewedSelection.extend({
  saleId: z.literal(""),
  mode: z.literal("flexible"),
  override: z.literal(false),
  reason: z.literal(""),
});

export function useSessionBookingForm(
  kind: "reservation" | "waitlist",
  submit: (draft: SessionBookingDraft) => Promise<void>,
) {
  const form = useForm({
    defaultValues: { draft: initialDraft },
    validators: { onSubmit: z.object({ draft: kind === "waitlist" ? waitlist : reservation }) },
    onSubmit: ({ value }) => submit(value.draft),
  });
  const draft = useStore(form.store, (state) => state.values.draft);
  return {
    draft,
    setDraft: (
      value: SessionBookingDraft | ((draft: SessionBookingDraft) => SessionBookingDraft),
    ) => form.setFieldValue("draft", value),
    submit: () => {
      void form.handleSubmit();
    },
  };
}
