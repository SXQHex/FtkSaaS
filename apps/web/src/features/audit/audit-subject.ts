import { useQueries } from "@tanstack/react-query";
import { v7 as uuidv7 } from "uuid";
import type {
  AuditView,
  FinanceDirectoryEntry,
  Role,
  TrackingDirectoryItem,
} from "@ftksaas/api-contracts";
import type { AccountReadContext, ClientScope } from "../../lib/scoped-backend";
import { readTogether } from "../../lib/page-reads";
import { createReadSlots } from "../../lib/read-slots";
import { getTemporal } from "../../lib/temporal";
import { readEarningsDirectory } from "../earnings/earnings-read";
import { directoryDocuments, readDocumentDirectory } from "../documents/document-directory";
import { readFinanceDirectory, type DirectoryKind } from "../finance/finance-directory";
import { readProductHistory, readProductsManagementPage } from "../products/products";
import { readOwnPreview, readAudit } from "./audit-read";
import { sessionIdentity } from "../schedule/calendar-session";
import { actionKey } from "./audit-labels";

export type AuditSubjectRef = {
  type: string;
  id: string;
  operation: string;
  at: string;
  title?: string;
};
export type PaymentMethod = NonNullable<FinanceDirectoryEntry["method"]>;
export type AuditSubject =
  | {
      kind: "money";
      name: string | null;
      product: string | null;
      amount: string;
      currency: string;
      method: PaymentMethod | null;
    }
  | { kind: "session"; title?: string; startsAt: string; person?: string }
  | { kind: "role"; name?: string; role: Role }
  | { kind: "name"; name: string; version?: number | string; person?: string };

const roles: readonly string[] = [
  "owner",
  "org_manager",
  "center_manager",
  "staff",
  "instructor",
  "assistant",
  "student",
] satisfies Role[];
const methods: readonly string[] = ["cash", "bank_transfer", "card_pos"] satisfies PaymentMethod[];
export const isMethod = (value: string | null | undefined): value is PaymentMethod =>
  !!value && methods.includes(value);
const isRole = (value: string | undefined): value is Role => !!value && roles.includes(value);

type NamedRow = {
  subject?: AuditView["subject"] | null;
  subject_title?: string | null;
  subject_person_display?: string | null;
  subject_context?: AuditView["subject_context"];
  amount?: AuditView["amount"];
};

/** Satırın kendi adları: konu ve bağlı kişi. Kaynak adsız konuda tablo kodunu veya boş değer döndürür. */
export function sourceNames(row: NamedRow) {
  const title =
    row.subject_title && row.subject_title !== row.subject?.type ? row.subject_title : undefined;
  const person = row.subject_person_display ?? undefined;
  return { title, person: person === title ? undefined : person };
}

/** Adı yanında tutarıyla tanınan konular. */
const moneySubjects = ["cash_movements", "sales", "instructor_payments"];

/** Kaynağın satırla birlikte verdiği tutar, saat, sürüm veya rol; varsa ayrıca okuma gerekmez. */
export function sourceSubject(row: NamedRow): AuditSubject | undefined {
  const context = row.subject_context;
  const { title, person } = sourceNames(row);
  if (row.amount && row.subject && moneySubjects.includes(row.subject.type))
    return {
      kind: "money",
      name: person ?? title ?? null,
      product: null,
      amount: row.amount.amount_minor,
      currency: row.amount.currency,
      method: isMethod(row.amount.method) ? row.amount.method : null,
    };
  if (!context) return undefined;
  if (isRole(context.role)) return { kind: "role", name: person ?? title, role: context.role };
  if (context.starts_at) return { kind: "session", title, startsAt: context.starts_at, person };
  if (context.version_label && title)
    return {
      kind: "name",
      name: title,
      version: context.version_label.replace(/^v(?=\d)/i, ""),
      person,
    };
  return undefined;
}

/** İşlemin konusu satırın kendisinden, eski kaynakta sonucundan veya denetim kaydından gelir. */
export const operationReference = (row: TrackingDirectoryItem, record?: AuditView) =>
  row.subject ?? row.result_reference ?? record?.subject;

const movementKinds: Partial<Record<string, DirectoryKind>> = {
  collection_record: "collection",
  sale: "sale",
  sale_renew: "sale",
  sale_refund: "refund",
};
/** Adı kaydın kendi başlığından gelen konular. */
export const namedSubjects = [
  "people",
  "centers",
  "rooms",
  "classes",
  "events",
  "product_versions",
];
const maxPages = 5;
const subjectStaleTime = 60_000;
// Tek başına çağrılması gereken dizin okumaları, listeyi yavaşlatmasın diye az sayıda yürür.
const withSubjectSlot = createReadSlots(3);
/** Okumaları tek istekte toplanan konular; sıra beklemezler. */
const gatheredSubjects = ["sessions", "reservations", "role_assignments"];

const centerRequest = (scope: ClientScope) => ({
  client_api_version: 1 as const,
  request_id: uuidv7(),
  org_id: scope.orgId,
  center_id: scope.centerId,
});

/** Aynı kaynağı isteyen satırlar tek okumayı paylaşır. */
function shared<T>(
  scope: ClientScope,
  key: readonly unknown[],
  read: (context: AccountReadContext) => Promise<T>,
  context: AccountReadContext,
): Promise<T> {
  return context.client.fetchQuery({
    queryKey: ["audit-subject", scope, "source", ...key],
    queryFn: (inner) => read(inner),
    staleTime: subjectStaleTime,
    retry: false,
  });
}

// Kaydın gününü kapsayan aralık: hareketin tarihi kullanıcı tarafından birkaç saat geriye girilebilir.
// Aynı günün kayıtları aynı aralığı okur.
async function around(at: string) {
  const day = (await getTemporal()).Instant.from(at)
    .toZonedDateTimeISO("UTC")
    .startOfDay()
    .toInstant();
  return {
    starts_at: day.subtract({ hours: 36 }).toString(),
    ends_at: day.add({ hours: 24, minutes: 5 }).toString(),
  };
}

async function findPage<Row>(
  read: (cursor?: string) => Promise<{ items: Row[]; next_cursor?: string | null }>,
  match: (row: Row) => boolean,
) {
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page += 1) {
    const data = await read(cursor);
    const row = data.items.find(match);
    if (row) return row;
    cursor = data.next_cursor ?? undefined;
    if (!cursor) return undefined;
  }
  return undefined;
}

async function readProductVersion(
  scope: ClientScope,
  id: string,
  name: string,
  context: AccountReadContext,
) {
  const page = await readProductsManagementPage(scope, "all", name, undefined, context);
  const current = page.items.find((row) => row.version_id === id);
  if (current) return current.version_number;
  for (const product of page.items.filter((row) => row.name === name)) {
    const history = await readProductHistory(scope, product.id, "versions", undefined, context);
    for (const row of history.items)
      if (row.id === id && "version_number" in row) return row.version_number;
  }
  return undefined;
}

async function readDocumentName(scope: ClientScope, id: string, context: AccountReadContext) {
  for (const level of ["center", "organization"] as const) {
    const row = await findPage(
      (cursor) =>
        shared(
          scope,
          ["documents", level, cursor],
          (inner) => readDocumentDirectory(scope, { view: "documents", level, cursor }, inner),
          context,
        ).then((page) => ({ ...page, items: directoryDocuments(page) })),
      (item) => item.latest_version?.version_id === id,
    );
    if (row)
      return {
        kind: "name" as const,
        name: row.name,
        version: row.latest_version?.version ?? undefined,
      };
  }
  return null;
}

const readTitledSession = (scope: ClientScope, id: string, context: AccountReadContext) =>
  shared(
    scope,
    ["session", id],
    async (inner) =>
      sessionIdentity(
        await readTogether(
          scope,
          "session_get_v1",
          { ...centerRequest(scope), session_id: id, include_title: true },
          inner,
        ),
        id,
      ),
    context,
  );

async function readSession(scope: ClientScope, id: string, context: AccountReadContext) {
  const session = await readTitledSession(scope, id, context);
  return { kind: "session" as const, title: session.title, startsAt: session.starts_at };
}

/** Kaydın konusunu, sahibinin kendi yetkili okumasından adlandırır. Bulunamayan konu için `null` döner. */
export async function readAuditSubject(
  scope: ClientScope,
  ref: AuditSubjectRef,
  context: AccountReadContext,
): Promise<AuditSubject | null> {
  if (ref.type === "cash_movements" || ref.type === "sales") {
    const interval = await around(ref.at);
    const kind = movementKinds[actionKey(ref.operation)];
    const row = await findPage(
      (cursor) =>
        shared(
          scope,
          ["movements", kind, interval, cursor],
          (inner) =>
            readFinanceDirectory(
              scope,
              "movements",
              interval,
              kind ? { kind } : {},
              cursor,
              inner.signal,
              inner,
              100,
            ),
          context,
        ),
      (item) => (kind === "refund" ? item.source_sale_id : item.id) === ref.id,
    );
    return row
      ? {
          kind: "money",
          name: row.display_name,
          product: row.product_name,
          amount: row.amount_minor,
          currency: row.currency,
          method: row.method,
        }
      : null;
  }
  if (ref.type === "instructor_payments") {
    const interval = await around(ref.at);
    const row = await findPage(
      (cursor) =>
        shared(
          scope,
          ["payments", interval, cursor],
          (inner) => readEarningsDirectory(scope, "payments", { interval, cursor }, inner),
          context,
        ),
      (item) => item.kind === "payment" && item.id === ref.id,
    );
    return row?.kind === "payment"
      ? {
          kind: "money",
          name: row.display_name,
          product: null,
          amount: row.amount_minor,
          currency: row.currency,
          method: row.payment?.method ?? null,
        }
      : null;
  }
  if (ref.type === "sessions") return readSession(scope, ref.id, context);
  if (ref.type === "reservations") {
    const page = await readTogether(
      scope,
      "reservation_list_v1",
      {
        ...centerRequest(scope),
        reservation_id: ref.id,
        include_person_display_names: true,
        page: { limit: 1 },
      },
      context,
    );
    const row = page.items.find(({ id }) => id === ref.id);
    return row
      ? {
          ...(await readSession(scope, row.session_id, context)),
          person: row.person_display_name,
        }
      : null;
  }
  if (ref.type === "role_assignments") {
    const row = await findPage(
      (cursor) =>
        shared(
          scope,
          ["roles", cursor],
          (inner) =>
            readTogether(
              scope,
              "roles_list_v1",
              {
                ...centerRequest(scope),
                include_person_display_names: true,
                page: { limit: 100, ...(cursor ? { cursor } : {}) },
              },
              inner,
            ),
          context,
        ),
      (item) => item.id === ref.id,
    );
    return row ? { kind: "role", name: row.person_display_name, role: row.role } : null;
  }
  if (ref.type === "document_versions") return readDocumentName(scope, ref.id, context);
  if (namedSubjects.includes(ref.type)) {
    let name = ref.title;
    if (!name) {
      const data = await readAudit(scope, { query: ref.id, period: "all", limit: 1 }, context);
      const row = data.items.find(({ subject }) => subject.id === ref.id);
      if (row?.subject_title !== ref.type) name = row?.subject_title ?? undefined;
    }
    if (!name) return null;
    if (ref.type !== "product_versions") return { kind: "name", name };
    // Paketleri okuyamayan kişi için kaydın kendi adı kalır.
    const version = await readProductVersion(scope, ref.id, name, context).catch(() => undefined);
    return { kind: "name", name, version };
  }
  return null;
}

/** Kaynağın verdiği ad yeterli olmayan konular: tutar, saat, rol veya sürüm kendi okumasından gelir. */
export const detailedSubjects = [
  "product_versions",
  "cash_movements",
  "sales",
  "instructor_payments",
  "sessions",
  "reservations",
  "role_assignments",
  "document_versions",
];
const readable = new Set([...namedSubjects, ...detailedSubjects]);

/** Okunamayan veya yetki dışı konu satırı engellemez; satır genel nesne adıyla kalır. */
export function useAuditSubjects(scope: ClientScope, refs: AuditSubjectRef[]) {
  const unique = [
    ...new Map(
      refs
        .filter(({ type }) => readable.has(type))
        .map((ref) => [`${ref.operation}:${ref.id}`, ref]),
    ).values(),
  ];
  return useQueries({
    queries: unique.map((ref) => ({
      queryKey: ["audit-subject", scope, ref] as const,
      queryFn: (context: AccountReadContext) =>
        gatheredSubjects.includes(ref.type)
          ? readAuditSubject(scope, ref, context)
          : withSubjectSlot(async () => {
              context.signal.throwIfAborted();
              return readAuditSubject(scope, ref, context);
            }),
      retry: false,
      staleTime: subjectStaleTime,
      refetchOnWindowFocus: false,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, index) => {
          const ref = unique[index];
          return ref && !result.isError && result.data
            ? [[`${ref.operation}:${ref.id}`, result.data] as const]
            : [];
        }),
      ),
  });
}

/** Önizlemenin seansı, bildirim alacak üye sayısı ve engelleri tek okumada. */
export async function readSessionChange(
  scope: ClientScope,
  previewId: string,
  context: AccountReadContext,
) {
  const preview = await readOwnPreview(scope, previewId, context);
  const first = preview.sessions?.[0];
  if (!preview.sessions || !first) return null;
  const session = await readTitledSession(scope, first.session_id, context);
  return {
    title: session.title,
    from: session.starts_at,
    to: first.interval.starts_at,
    count: preview.sessions.length,
    recipients: preview.notify_member_count,
    conflict: preview.blockers.some(({ code }) => code === "RESOURCE_CONFLICT"),
    blocked: preview.blockers.length > 0,
  };
}
export type SessionChange = NonNullable<Awaited<ReturnType<typeof readSessionChange>>>;

/** Aynı bilgi satırın kendi ayrıntısındaysa önizleme ve seans ayrıca okunmaz. */
export function sourceSessionChange(row: TrackingDirectoryItem): SessionChange | undefined {
  const start = row.diff?.changes.find(({ field }) => field === "starts_at");
  const { title } = sourceNames(row);
  if (
    !row.blockers ||
    !title ||
    typeof start?.new_value !== "string" ||
    typeof start.old_value !== "string"
  )
    return undefined;
  return {
    title,
    from: start.old_value,
    to: start.new_value,
    count: row.effects?.sessions_changed ?? 1,
    recipients: row.effects?.members_notified,
    conflict: row.blockers.codes.includes("RESOURCE_CONFLICT"),
    blocked: row.blockers.count > 0,
  };
}

export function useSessionChanges(scope: ClientScope, previews: TrackingDirectoryItem[]) {
  const known = previews.flatMap((row) => {
    const change = sourceSessionChange(row);
    return change ? [[row.id, change] as const] : [];
  });
  const found = new Set(known.map(([id]) => id));
  // Başkasının önizlemesi onun adına okunmaz.
  const rows = previews.filter((row) => row.own !== false && !found.has(row.id));
  const read = useQueries({
    queries: rows.map((row) => ({
      queryKey: ["audit-subject", scope, "session-change", row.id] as const,
      queryFn: (context: AccountReadContext) =>
        withSubjectSlot(async () => {
          context.signal.throwIfAborted();
          return readSessionChange(scope, row.id, context);
        }),
      retry: false,
      staleTime: subjectStaleTime,
      refetchOnWindowFocus: false,
    })),
    combine: (results) =>
      new Map(
        results.flatMap((result, index) => {
          const row = rows[index];
          return row && !result.isError && result.data ? [[row.id, result.data] as const] : [];
        }),
      ),
  });
  return new Map([...read, ...known]);
}
