import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@ftksaas/ui/components/alert";
import { Button } from "@ftksaas/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@ftksaas/ui/components/card";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@ftksaas/ui/components/item";

export type MemberFollowupCohort = "renewal_due" | "inactive_student";

interface MemberFollowupCardRow {
  id: string;
  name: string;
  detail: string;
  planned?: string;
}

interface MemberFollowupCardData {
  rows: MemberFollowupCardRow[];
  pending: boolean;
  error: boolean;
  onRetry: () => void;
  onMore?: () => void;
}

export function MemberFollowupCards({
  cohorts,
  canAdd,
  onPerson,
  onAdd,
}: {
  cohorts: Record<MemberFollowupCohort, MemberFollowupCardData>;
  canAdd: boolean;
  onPerson: (id: string) => void;
  onAdd: (row: MemberFollowupCardRow, kind: MemberFollowupCohort) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="mt-1 grid gap-4 min-[901px]:grid-cols-2">
      {(["renewal_due", "inactive_student"] as const).map((kind) => {
        const { rows, pending, error, onRetry, onMore } = cohorts[kind];
        const title = t(($) => $.leads.memberFollowupCards[kind].title);
        const description = t(($) => $.leads.memberFollowupCards[kind].description);
        return (
          <Card key={kind} role="region" aria-label={title} className="gap-3.5">
            <CardHeader className="gap-0.5 px-5">
              <CardTitle role="heading" aria-level={2} className="leading-[1.4] tracking-[-0.01em]">
                {title}
              </CardTitle>
              <CardDescription className="leading-normal">{description}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 px-5">
              {error && (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>
                    {t(($) => $.leads.readFailed)}
                    <Button
                      variant="outline-subtle"
                      size="sm"
                      onPress={onRetry}
                      isDisabled={pending}
                    >
                      {t(($) => $.people.refresh)}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              {!error && rows.length === 0 && pending && (
                <p role="status" className="text-sm text-muted-foreground">
                  {t(($) => $.leads.loading)}
                </p>
              )}
              {!error && (!pending || rows.length > 0) && (
                <ItemGroup className="overflow-hidden rounded-[0.625rem] border has-data-[size=xs]:gap-0 [&>[data-slot=item]+[data-slot=item]]:border-t [&>[data-slot=item]+[data-slot=item]]:border-border">
                  {rows.length === 0 && (
                    <Item role="listitem" size="xs" className="rounded-none border-0 px-3 py-2.5">
                      <ItemDescription size="sm">
                        {t(($) => $.leads.noMemberFollowupRows)}
                      </ItemDescription>
                    </Item>
                  )}
                  {rows.map((row) => (
                    <Item
                      key={row.id}
                      role="listitem"
                      size="xs"
                      className="rounded-none border-0 px-3 py-2.5"
                    >
                      <ItemContent className="min-w-0 gap-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <ItemTitle>
                            <Button
                              variant="ghost"
                              size="xs"
                              className="min-h-0 rounded-none border-0 p-0 text-sm leading-[1.5] hover:bg-transparent"
                              onPress={() => onPerson(row.id)}
                            >
                              {row.name}
                            </Button>
                          </ItemTitle>
                          {row.planned && (
                            <span className="text-sm text-muted-foreground tabular-nums">
                              {row.planned}
                            </span>
                          )}
                        </div>
                        <ItemDescription size="sm">
                          {row.detail}
                          {!row.planned && canAdd && (
                            <>
                              {" · "}
                              <Button
                                variant="ghost"
                                size="xs"
                                className="min-h-[1.375rem] px-1.5 py-0 text-[0.8125rem] text-foreground"
                                onPress={() => onAdd(row, kind)}
                              >
                                {t(($) => $.leads.addFollowup)}
                              </Button>
                            </>
                          )}
                        </ItemDescription>
                      </ItemContent>
                    </Item>
                  ))}
                </ItemGroup>
              )}
              {!error && onMore && (
                <Button
                  variant="outline-subtle"
                  size="sm"
                  className="self-start"
                  isDisabled={pending}
                  onPress={onMore}
                >
                  {t(($) => $.leads.memberFollowupMore)}
                </Button>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
