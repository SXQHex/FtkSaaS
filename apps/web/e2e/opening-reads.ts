import type { BrowserContext, Page, Request, Response, Route } from "@playwright/test";
import type { PageRead, SafeError } from "@ftksaas/api-contracts";

type Matcher = Parameters<Page["route"]>[0];
type Handler = Parameters<Page["route"]>[1];
type Options = Parameters<Page["route"]>[2];
interface Registration {
  matcher: Matcher;
  handler: Handler;
  remaining: number;
}
type Order = () => Registration[];
type Answer = Parameters<Route["fulfill"]>[0];

const endpoint = "/functions/v1/backend-v1/page_reads_get_v1";
const traceId = "019a7b00-0000-7000-8000-000000000999";

function matches(matcher: Matcher, url: string) {
  if (matcher instanceof RegExp) return matcher.test(url);
  if (typeof matcher === "function") return matcher(new URL(url));
  if (typeof matcher !== "string") return false;
  const pattern = matcher
    .split("**")
    .map((part) =>
      part
        .split("*")
        .map((text) => text.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join(".*");
  return new RegExp(`^${pattern}$`).test(url);
}

/**
 * Senaryonun tek tek yazdığı okumalardan oluşan toplu istek. Finans özeti ve Denetim satır adları
 * toplu isteği kendi senaryolarında karşılar.
 */
function openingReads(request: Request): PageRead[] | undefined {
  if (request.method() !== "POST" || !new URL(request.url()).pathname.endsWith(endpoint))
    return undefined;
  const { reads } = request.postDataJSON() as { reads?: PageRead[] };
  const own = (operation: string) => reads?.some((read) => read.operation === operation);
  if (own("account_get_v1") || own("centers_list_v1")) return reads;
  return reads?.every(({ operation }) => operation === "finance_get_v1") ||
    new URL(request.frame().url()).pathname.endsWith("/audit")
    ? undefined
    : reads;
}

/** İstekteki API okumaları; ortak açılışın toplu isteği taşıdığı okumalar olarak sayılır. */
export function backendReads(request: Request): { operation: string; request: unknown }[] {
  const operation = /\/functions\/v1\/backend-v1\/([a-z0-9_]+)$/.exec(
    new URL(request.url()).pathname,
  )?.[1];
  if (!operation || request.method() !== "POST") return [];
  return openingReads(request) ?? [{ operation, request: request.postDataJSON() as unknown }];
}

/** İstek, tek başına veya toplu istek içinde, bu okumayı taşıyor mu? */
export const carriesRead = (request: Request, operation: string) =>
  backendReads(request).some((read) => read.operation === operation);

/** Yanıtın, tek başına veya ortak açılış içinde, bu okuma için taşıdığı zarf. */
export async function backendReadResult(response: Response, operation: string): Promise<unknown> {
  const envelope = (await response.json()) as {
    data?: { results?: { operation: string; result: unknown }[] };
  };
  return openingReads(response.request())
    ? envelope.data?.results?.find((entry) => entry.operation === operation)?.result
    : envelope;
}

const refusal = (code: SafeError["code"], retryable: boolean) => ({
  ok: false,
  error: { code, retryable, trace_id: traceId },
});
const unavailable = refusal("SERVICE_UNAVAILABLE", true);
const undescribed = refusal("SERVICE_UNAVAILABLE", false);

/** Tek okumanın, o okumayı karşılayan senaryo işleyicisinden aldığı zarf. */
async function answerRead(
  read: PageRead,
  route: Route,
  registrations: Registration[],
): Promise<unknown> {
  const batch = route.request();
  const url = batch.url().replace("page_reads_get_v1", read.operation);
  const body = JSON.stringify(read.request);
  const single: Partial<Request> = {
    url: () => url,
    postData: () => body,
    postDataJSON: () => JSON.parse(body) as unknown,
    postDataBuffer: () => Buffer.from(body),
  };
  const request = new Proxy(batch, {
    get(target, key) {
      const own: unknown = Reflect.get(single, key) ?? Reflect.get(target, key);
      return typeof own === "function" ? (own.bind(target) as unknown) : own;
    },
  });
  for (const registration of [...registrations].reverse()) {
    if (registration.remaining <= 0 || !matches(registration.matcher, url)) continue;
    registration.remaining -= 1;
    const outcome = await new Promise<{ envelope?: unknown; next?: true }>((resolve, reject) => {
      const fulfill = async (answer?: Answer) => {
        const text = answer?.body?.toString();
        let envelope: unknown = answer?.json;
        if (envelope === undefined && text)
          try {
            envelope = JSON.parse(text) as unknown;
          } catch {
            envelope = undefined;
          }
        // A gateway page or an empty body never reaches the result list of the source.
        resolve({
          envelope:
            envelope && typeof envelope === "object" && "ok" in envelope ? envelope : unavailable,
        });
      };
      const own: Partial<Route> = {
        request: () => request,
        fulfill,
        abort: async () => resolve({ envelope: unavailable }),
        fallback: async () => resolve({ next: true }),
        continue: async () => resolve({ next: true }),
      };
      const readRoute = new Proxy(route, {
        get: (target, key) => (Reflect.get(own, key) ?? Reflect.get(target, key)) as unknown,
      });
      Promise.resolve(registration.handler(readRoute, request)).catch(reject);
    });
    if (!outcome.next) return outcome.envelope;
  }
  return unhandled;
}

const contexts = new WeakMap<BrowserContext, Registration[]>();
const unhandled = Symbol("unhandled");

/** Kaydı senaryonun yaptığı gibi yapar ve aynı işleyiciyi ortak açılışın okumaları için de tutar. */
function remember(owner: Page | BrowserContext, registrations: Registration[], order: Order) {
  const register = owner.route.bind(owner);
  owner.route = async (matcher: Matcher, handler: Handler, options?: Options) => {
    registrations.push({ matcher, handler, remaining: options?.times ?? Infinity });
    return register(
      matcher,
      async (route, request) => {
        if (!(await answerOpening(route, order()))) await handler(route, request);
      },
      options,
    );
  };
}

async function answerOpening(route: Route, registrations: Registration[]) {
  const reads = openingReads(route.request());
  if (!reads) return false;
  const answers = await Promise.all(reads.map((read) => answerRead(read, route, registrations)));
  const results = reads.map(({ operation }, at) => {
    const answer = answers[at];
    // The management shell asks for it early; most scenarios never describe a subscription.
    const result =
      answer === unhandled && operation === "subscription_get_v1" ? undescribed : answer;
    if (result === unhandled) throw new Error(`Unhandled opening read: ${operation}`);
    return { operation, result };
  });
  await route.fulfill({ json: { ok: true, data: { results }, trace_id: traceId } });
  return true;
}

/**
 * Sunucu gibi davranır: ortak açılışın toplu isteğini okumalarına ayırır, her birini senaryonun o
 * işlem için yazdığı işleyiciden geçirir ve sonuçları istek sırasıyla tek yanıtta döndürür.
 */
export async function answerOpeningReads(page: Page) {
  const context = page.context();
  let shared = contexts.get(context);
  if (!shared) {
    shared = [];
    contexts.set(context, shared);
    const own = shared;
    remember(context, own, () => own);
  }
  const sharedRoutes = shared;
  const own: Registration[] = [];
  const order = () => [...sharedRoutes, ...own];
  const register = page.route.bind(page);
  remember(page, own, order);
  await register(`**${endpoint}`, async (route) => {
    if (!(await answerOpening(route, order()))) await route.fallback();
  });
}
