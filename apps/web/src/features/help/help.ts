import type { HelpGroup } from "./help-view";

export const helpAnswerLinks = [
  "people",
  "products",
  "documents",
  "schedule",
  "studio",
  "requests",
  "earnings",
  "finance",
  "appearance",
] as const;

const answerMarkup = new RegExp(`</?(?:${helpAnswerLinks.join("|")})>`, "g");

export function filterHelpGroups(groups: HelpGroup[], query: string) {
  const normalize = (value: string) => value.normalize("NFC").toLocaleLowerCase("tr-TR").trim();
  const wanted = normalize(query);
  if (!wanted) return groups;
  return groups
    .map((group) => ({
      ...group,
      questions: group.questions.filter((row) =>
        normalize(`${row.question} ${row.answer.replace(answerMarkup, "")}`).includes(wanted),
      ),
    }))
    .filter((group) => group.questions.length > 0);
}
