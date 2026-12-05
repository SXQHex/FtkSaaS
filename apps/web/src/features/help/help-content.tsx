import { useEffect, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useRouter } from "@tanstack/react-router";
import { Link } from "react-aria-components";
import type { NavigationKey } from "../workspace/navigation";
import { filterHelpGroups, helpAnswerLinks } from "./help";
import { HelpView, type HelpGroup } from "./help-view";
export function HelpContent({
  navigationHrefs,
}: {
  navigationHrefs: ReadonlyMap<NavigationKey, string | undefined>;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [feedback, setFeedback] = useState("");
  const address = useRef<HTMLElement>(null);
  const clearFeedback = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastFeedback = useRef("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(clearFeedback.current);
    };
  }, []);
  const content = t(($) => $.help.groups, { returnObjects: true });
  const groups: HelpGroup[] = Object.entries(content).map(([id, group]) => ({
    id,
    title: group.title,
    questions: Object.entries<Omit<HelpGroup["questions"][number], "id">>(group.questions).map(
      ([id, row]) => ({ id, ...row }),
    ),
  }));
  const support = t(($) => $.help.contact, { returnObjects: true });
  const answerLinks: Record<string, ReactElement> = {};
  for (const key of helpAnswerLinks) {
    let href =
      key === "appearance"
        ? `${navigationHrefs.get("account") ?? "/account"}#account-appearance`
        : navigationHrefs.get(key);
    if (href && key === "studio") href += "?section=resources";
    answerLinks[key] = href ? (
      <Link href={href} className="text-foreground focus-visible:rounded-sm focus-visible:ring-2" />
    ) : (
      <span />
    );
  }
  async function copy() {
    let message: string;
    try {
      await navigator.clipboard.writeText(support.email);
      message = t(($) => $.help.copied);
    } catch {
      message = t(($) => $.help.copyFailed);
      const selection = window.getSelection();
      if (address.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(address.current);
        selection.removeAllRanges();
        selection.addRange(range);
        message = t(($) => $.help.copySelected);
      }
    }
    if (!mounted.current) return;
    clearTimeout(clearFeedback.current);
    // A repeated message must still be announced from the existing live region.
    if (message === lastFeedback.current) message += "\u00a0";
    lastFeedback.current = message;
    setFeedback(message);
    clearFeedback.current = setTimeout(() => setFeedback(""), 4_000);
  }
  return (
    <HelpView
      groups={filterHelpGroups(groups, query)}
      query={query}
      onQuery={setQuery}
      answerLinks={answerLinks}
      searchMembers={Boolean(navigationHrefs.get("people"))}
      support={support}
      supportAddressRef={address}
      onCopy={() => {
        void copy();
      }}
      feedback={feedback}
      statesHref={router.buildLocation({ to: "/help", search: { view: "states" } }).href}
    />
  );
}
