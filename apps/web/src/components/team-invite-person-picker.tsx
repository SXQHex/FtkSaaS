import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Label, ListBoxLoadMoreItem } from "react-aria-components";
import type { PersonSummary } from "@ftksaas/api-contracts";
import { Button } from "@ftksaas/ui/components/button";
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@ftksaas/ui/components/combobox";
import { Field } from "@ftksaas/ui/components/field";
import type { ClientScope } from "../lib/scoped-backend";
import { readTeamPeople, type ManagerRole } from "../features/settings/settings-team";

export function TeamInvitePersonPicker({
  scope,
  directory,
  disabled,
  onSelected,
}: {
  scope: ClientScope;
  directory?: ManagerRole;
  disabled: boolean;
  onSelected: (person: PersonSummary) => void;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const term = input.trim();
  useEffect(() => {
    const timeout = window.setTimeout(() => setQuery(term), 250);
    return () => window.clearTimeout(timeout);
  }, [term]);
  const current = term.length >= 2 && query === term && !disabled;
  const people = useInfiniteQuery({
    queryKey: ["team-invite-people", scope, directory, query],
    queryFn: ({ pageParam, ...context }) =>
      readTeamPeople(scope, query, pageParam, directory, context),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page, _pages, _cursor, cursors) =>
      page.next_cursor && !cursors.includes(page.next_cursor) ? page.next_cursor : undefined,
    enabled: current,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const options =
    current && !people.isError ? (people.data?.pages.flatMap((page) => page.items) ?? []) : [];
  return (
    <Field>
      <Combobox
        inputValue={input}
        onInputChange={setInput}
        value={null}
        onChange={(key) => {
          const selected = options.find((person) => person.id === key);
          if (selected) onSelected(selected);
        }}
        isDisabled={disabled}
        allowsEmptyCollection
        allowsCustomValue
        className="flex min-w-0 flex-col gap-1"
      >
        <Label className="text-sm font-medium">
          {t(($) =>
            directory ? $.settings.teamNative.searchOrganization : $.settings.teamNative.search,
          )}
        </Label>
        <ComboboxInput
          className="w-full"
          autoFocus
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={200}
          showTrigger={false}
        />
        <ComboboxContent
          className="max-w-[calc(100vw-2rem)]"
          UNSTABLE_portalContainer={portalContainer ?? undefined}
        >
          <ComboboxList
            renderEmptyState={() => (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {t(($) =>
                  term.length < 2
                    ? $.settings.teamNative.searchMinimum
                    : !current || people.isPending
                      ? $.settings.teamNative.searchPending
                      : people.isError
                        ? $.settings.teamNative.searchFailed
                        : $.settings.teamNative.searchEmpty,
                )}
              </p>
            )}
          >
            <ComboboxCollection items={options}>
              {(person) => {
                const email = person.contacts?.find((contact) => contact.kind === "email")?.value;
                return (
                  <ComboboxItem id={person.id} textValue={person.display_name}>
                    <span className="min-w-0 wrap-anywhere">
                      {person.display_name}
                      {email && (
                        <span className="block text-xs text-muted-foreground">{email}</span>
                      )}
                    </span>
                  </ComboboxItem>
                );
              }}
            </ComboboxCollection>
            {current && people.hasNextPage && !people.isError && (
              <ListBoxLoadMoreItem
                onLoadMore={() => {
                  void people.fetchNextPage({ cancelRefetch: false });
                }}
                isLoading={people.isFetchingNextPage}
                aria-label={t(($) => $.settings.teamNative.searchPending)}
              />
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {current && people.isError && (
        <Button type="button" variant="outline" size="sm" onPress={() => void people.refetch()}>
          {t(($) => $.states.retry)}
        </Button>
      )}
      <div ref={setPortalContainer} className="contents" />
    </Field>
  );
}
