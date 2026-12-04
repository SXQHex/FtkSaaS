---
name: ftksaas-zod
description: Use when writing or reviewing Zod schemas in FtkSaaS apps/web for form drafts, URL search and params, parsing untrusted input, coercion, transforms, or validation errors.
---

# FtkSaaS Zod

Check the installed Zod version against the [web manifest](../../../apps/web/package.json). Use the schema at the input boundary that owns the rules, and reuse the feature's existing schema before adding one.

## Parse and map at the boundary

- Use `safeParse` when a caller must handle invalid input in normal flow and `parse` where the boundary's error handler owns the failure. Consume the parsed data. Use the async variant for async refinement or transformation. Use `z.input<typeof schema>` for draft inputs and `z.output<typeof schema>` for parsed values when coercion or transforms make them differ. [Zod basics](https://zod.dev/basics), [Input and output types](https://zod.dev/basics#inferring-types), [Person draft and intent](../../../apps/web/src/features/people/people.ts)
- Choose unknown-key behavior intentionally. `z.object` strips unknown fields, `z.strictObject` rejects them, and `z.looseObject` retains them. Preserve omitted fields, explicit `null`, empty strings, `false`, and zero according to the receiving contract. Coerce only a representation the boundary accepts. Use a literal mapping or a configured `z.stringbool` for textual booleans and reserve `z.coerce.boolean()` for JavaScript truthiness. [Objects](https://zod.dev/api#objects), [Coercion](https://zod.dev/api#coercion), [String booleans](https://zod.dev/api#stringbools)
- Keep local form and URL validation separate from the wire contract. Map parsed draft values to the generated `@ftksaas/api-contracts` request, and use its typed client for response validation. Reuse the feature's authorized selectors and backend checks for scope, permissions, and business decisions. Map Zod issue paths to the feature's localized field errors. For a new error mapping, use `z.flattenError` for a flat shape or `z.treeifyError` for nested values. [Wire and read boundaries](../../../docs/client-integration.md#wire-ve-okuma-sınırları), [Error formatting](https://zod.dev/error-formatting), [FtkSaaS TanStack Form](../ftksaas-tanstack-form/SKILL.md)

## Route input

- For search validation, read the official `skills/router-core/search-params/SKILL.md` inside the installed `@tanstack/router-core` package. Resolve it from `@tanstack/react-router` if it is transitive. Check Router's JSON-decoded input shape first. Use `z.boolean()` for decoded booleans, and an explicit textual parser if the URL contract also accepts strings. Pass a Zod v4 schema to `validateSearch` directly when its error and output behavior match the route. [Router search guide](https://tanstack.com/router/latest/docs/guide/search-params#validating-and-typing-search-params), [Public calendar example](../../../apps/web/src/routes/public.$slug.calendar.tsx)
- Account for inherited search before choosing strict validation. A schema can strip a key from its parsed result while Router retains it in merged search. Select known validated values explicitly when forming a request. Apply the route's fallback policy and override an invalid field explicitly when the route needs to clear it. [Calendar return helper](../../../apps/web/src/features/auth/calendar-session-return.ts)
- Keep redirect destinations constrained to the existing allow-listed route helper. Validate again when consuming a stored redirect destination. Verify changed parsing with malformed input, missing values, and the specific coercion, transformation, or unknown-key behavior being introduced. [Calendar return helper](../../../apps/web/src/features/auth/calendar-session-return.ts), [Calendar return tests](../../../apps/web/src/features/auth/calendar-session-return.test.ts)
