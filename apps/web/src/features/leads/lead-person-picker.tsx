import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ClientScope } from "../../lib/scoped-backend";
import type { PersonSummary } from "@ftksaas/api-contracts";
import { readPeoplePage } from "../people/people";
import { peopleKeys } from "../people/people-query";
import { Field, FieldLabel } from "@ftksaas/ui/components/field";
import { Input } from "@ftksaas/ui/components/input";
import { NativeSelect, NativeSelectOption } from "@ftksaas/ui/components/native-select";
import { LeadsPagination } from "@/components/leads-view";
import { UnreadRow } from "@/components/unread-row";
import { keepsReadContent, temporaryReadRetry } from "../../lib/backend";
export function LeadPersonPicker({
  scope,
  selected,
  onSelect,
  disabled = false,
}: {
  scope: ClientScope;
  selected: PersonSummary | null;
  onSelect: (person: PersonSummary | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation(),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]),
    [index, setIndex] = useState(0);
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setCursors([undefined]);
      setIndex(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search, query]);
  const people = useQuery({
    queryKey: [...peopleKeys.picker(scope), query, cursors[index]],
    queryFn: (context) =>
      readPeoplePage(scope, query, cursors[index], undefined, undefined, undefined, context),
    placeholderData: keepPreviousData,
    ...temporaryReadRetry,
  });
  const items = keepsReadContent(people) ? (people.data?.items ?? []) : [],
    options =
      selected && !items.some((row) => row.id === selected.id) ? [selected, ...items] : items;
  return (
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor="lead-person-search">{t(($) => $.leads.searchPerson)}</FieldLabel>
        <Input
          id="lead-person-search"
          type="search"
          value={search}
          disabled={disabled}
          onChange={(event) => setSearch(event.target.value)}
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="lead-person">{t(($) => $.leads.person)}</FieldLabel>
        <NativeSelect
          id="lead-person"
          value={selected?.id ?? ""}
          disabled={disabled || people.isPending || people.isPlaceholderData}
          onChange={(event) =>
            onSelect(options.find((row) => row.id === event.target.value) ?? null)
          }
        >
          <NativeSelectOption value="">{t(($) => $.leads.choose)}</NativeSelectOption>
          {options.map((row) => (
            <NativeSelectOption key={row.id} value={row.id}>
              {row.display_name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {people.isError && (
        <UnreadRow isDisabled={disabled || people.isFetching} onRetry={() => void people.refetch()}>
          {t(($) => $.leads.peopleReadFailed)}
        </UnreadRow>
      )}
      {(index > 0 || people.data?.next_cursor) && (
        <LeadsPagination
          label={t(($) => $.leads.recordPagination)}
          hasPrevious={index > 0}
          hasNext={Boolean(people.data?.next_cursor)}
          busy={disabled || people.isFetching}
          nextBlocked={people.isError}
          onPrevious={() => setIndex((value) => value - 1)}
          onNext={() => {
            const cursor = people.data?.next_cursor;
            if (cursor) {
              setCursors([...cursors.slice(0, index + 1), cursor]);
              setIndex(index + 1);
            }
          }}
        />
      )}
    </div>
  );
}
