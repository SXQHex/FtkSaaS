import { useId, type ReactElement, type Ref } from "react";
import { Trans, useTranslation } from "react-i18next";
import { SearchIcon } from "lucide-react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@ftksaas/ui/components/card";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@ftksaas/ui/components/accordion";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@ftksaas/ui/components/input-group";
import { ItemGroup, Item, ItemContent, ItemTitle, ItemActions } from "@ftksaas/ui/components/item";
import { Kbd } from "@ftksaas/ui/components/kbd";
import { Button, LinkButton } from "@ftksaas/ui/components/button";

const shortcutKeyColumns = "grid shrink-0 grid-cols-[repeat(2,3.25rem)] items-center gap-2";
export interface HelpGroup {
  id: string;
  title: string;
  questions: { id: string; question: string; answer: string }[];
}
export interface HelpSupport {
  email: string;
  response: string;
  hours: string;
}
export function HelpView({
  groups,
  query,
  onQuery,
  answerLinks,
  searchMembers,
  support,
  supportAddressRef,
  onCopy,
  feedback,
  statesHref,
}: {
  groups: HelpGroup[];
  query: string;
  onQuery: (value: string) => void;
  answerLinks: Record<string, ReactElement>;
  searchMembers: boolean;
  support: HelpSupport;
  supportAddressRef: Ref<HTMLElement>;
  onCopy: () => void;
  feedback: string;
  statesHref?: string;
}) {
  const { t } = useTranslation(),
    id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 pt-5 md:px-8 md:pb-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl leading-[1.25] font-semibold tracking-tight">
            {t(($) => $.help.title)}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{t(($) => $.help.description)}</p>
        </div>
        {statesHref && (
          <LinkButton variant="outline-subtle" href={statesHref}>
            {t(($) => $.help.states)}
          </LinkButton>
        )}
      </header>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 min-[1181px]:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <InputGroup variant="outline" className="w-full max-w-[26rem]">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label={t(($) => $.help.searchLabel)}
              placeholder={t(($) => $.help.searchPlaceholder)}
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              autoComplete="off"
            />
          </InputGroup>
          {groups.length === 0 ? (
            <p role="status" className="text-[0.8125rem] text-muted-foreground">
              {t(($) => $.help.empty)}
            </p>
          ) : (
            groups.map((group) => (
              <Card
                key={group.id}
                className="min-w-0 gap-2 pb-0"
                role="group"
                aria-labelledby={`${id}-${group.id}`}
              >
                <CardHeader>
                  <CardTitle className="text-sm">
                    <h2 id={`${id}-${group.id}`}>{group.title}</h2>
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-0">
                  <Accordion
                    key={`${group.id}:${query}`}
                    className="rounded-none border-0"
                    allowsMultipleExpanded
                    defaultExpandedKeys={query.trim() ? group.questions.map((row) => row.id) : []}
                  >
                    {group.questions.map((row) => (
                      <AccordionItem key={row.id} id={row.id} className="data-open:bg-transparent">
                        <AccordionTrigger className="min-h-11 items-center gap-4 border-0 px-5 py-2.5 hover:bg-muted/60 hover:no-underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                          {row.question}
                        </AccordionTrigger>
                        <AccordionContent className="max-w-[62ch] px-1 pb-3.5 text-muted-foreground">
                          <p className="whitespace-pre-line wrap-anywhere">
                            <Trans defaults={row.answer} components={answerLinks} />
                          </p>
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                </CardContent>
              </Card>
            ))
          )}
        </div>
        <aside
          className="flex min-w-0 flex-col gap-4 min-[1181px]:sticky min-[1181px]:top-[4.5rem]"
          aria-label={t(($) => $.help.supportAndShortcuts)}
        >
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-sm">
                <h2>{t(($) => $.help.support)}</h2>
              </CardTitle>
              <CardDescription>{t(($) => $.help.supportDescription)}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[minmax(0,5.5rem)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                <dt className="text-muted-foreground">{t(($) => $.help.email)}</dt>
                <dd ref={supportAddressRef} className="min-w-0 select-text wrap-anywhere">
                  {support.email}
                </dd>
                <dt className="text-muted-foreground">{t(($) => $.help.response)}</dt>
                <dd className="min-w-0 wrap-anywhere">{support.response}</dd>
                <dt className="text-muted-foreground">{t(($) => $.help.hours)}</dt>
                <dd className="min-w-0 whitespace-pre-line tabular-nums wrap-anywhere">
                  {support.hours}
                </dd>
              </dl>
            </CardContent>
            <CardFooter className="flex-wrap justify-between gap-x-3 gap-y-2 [.border-t]:pt-2.5">
              <p id={`${id}-copy-help`} className="text-[0.8125rem] text-muted-foreground">
                {t(($) => $.help.copyHelp)}
              </p>
              <Button
                variant="outline-subtle"
                size="sm"
                aria-describedby={`${id}-copy-help`}
                onPress={onCopy}
              >
                {t(($) => $.help.copy)}
              </Button>
              <p
                role="status"
                aria-atomic="true"
                className="basis-full text-xs wrap-anywhere empty:sr-only"
              >
                {feedback}
              </p>
            </CardFooter>
          </Card>
          <Card className="gap-1">
            <CardHeader>
              <CardTitle className="text-sm">
                <h2>{t(($) => $.help.shortcuts)}</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex justify-end py-1" aria-hidden="true">
                <div className={shortcutKeyColumns}>
                  <span className="text-center text-xs text-muted-foreground">Windows</span>
                  <span className="text-center text-xs text-muted-foreground">Mac</span>
                </div>
              </div>
              <ItemGroup className="gap-0">
                {(
                  [
                    [searchMembers ? "searchMembers" : "search", "Ctrl K", "⌘ K"],
                    ["close", "Esc", "Esc"],
                    ["select", "Enter", "Return"],
                    ["next", "Tab", "Tab"],
                  ] as const
                ).map(([key, windowsKeys, macKeys]) => (
                  <Item
                    role="listitem"
                    key={key}
                    className="flex-nowrap rounded-none border-0 px-0 py-3 not-last:border-b not-last:border-border"
                  >
                    <ItemContent>
                      <ItemTitle className="font-normal">
                        {t(($) => $.help.shortcutLabels[key])}
                      </ItemTitle>
                    </ItemContent>
                    <ItemActions>
                      <div className={shortcutKeyColumns}>
                        <Kbd className="justify-self-center rounded-sm whitespace-nowrap">
                          <span className="sr-only">Windows </span>
                          {windowsKeys}
                        </Kbd>
                        <Kbd className="justify-self-center rounded-sm whitespace-nowrap">
                          <span className="sr-only">Mac </span>
                          {macKeys}
                        </Kbd>
                      </div>
                    </ItemActions>
                  </Item>
                ))}
              </ItemGroup>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
