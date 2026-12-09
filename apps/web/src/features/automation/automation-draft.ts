export interface AutomationDraft {
  name: string;
  segmentId: string;
  trigger: string;
  action: "" | "email" | "task" | "inbox" | "followup";
  template: string;
  assignee: string;
  text: string;
  enabled: boolean;
  offsetDays: string;
  recipients: string[];
  /** Optional display title of an in_app send_reminder ("Gelen kutusu uyarısı: <title>"). */
  title?: string;
}
export const emptyAutomationDraft: AutomationDraft = {
  name: "",
  segmentId: "",
  trigger: "",
  action: "",
  template: "",
  assignee: "",
  text: "",
  enabled: false,
  offsetDays: "",
  recipients: [],
  title: "",
};
export type SegmentConditionKind = "remaining" | "ending" | "debt" | "noNext" | "kind";
export interface SegmentDraft {
  name: string;
  conditions: { id: string; kind: SegmentConditionKind; value: string }[];
}
export const emptySegmentDraft: SegmentDraft = { name: "", conditions: [] };
export interface AutomationChoice {
  id: string;
  name: string;
  disabled?: boolean;
}
