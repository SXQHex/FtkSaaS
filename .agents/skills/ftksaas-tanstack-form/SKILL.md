---
name: ftksaas-tanstack-form
description: Use when building or reviewing FtkSaaS apps/web forms with TanStack Form, including fields, validation timing, Zod integration, accessible errors, submission, or command recovery.
---

# FtkSaaS TanStack Form

Check the installed Form version against the [web manifest](../../../apps/web/package.json). Start from the feature's existing form, shared UI fields, and the relevant [workflow](../../../docs/workflows.md). Use [FtkSaaS Zod](../ftksaas-zod/SKILL.md) when changing a schema or parsed payload.

## Fields and validation

- Use `useForm` with explicit `defaultValues` in the shape the controls edit. Use `form.Field` and wire the control's value, `field.handleChange`, and `field.handleBlur`. Use a narrow `useSelector(form.store, selector)` for logic and `form.Subscribe` with a narrow selector for dependent UI. Use the shared React Aria controls and the feature's i18n messages. [Reactivity](https://tanstack.com/form/latest/docs/framework/react/guides/reactivity), [Form example](../../../apps/web/src/features/workspace/workspace-entry.tsx)
- Pass Zod v4 schemas directly to validators via Standard Schema. Choose field-level validation for single inputs and form-level validation for cross-field rules. Select blur, change, or submit timing to fit the interaction. Use `revalidateLogic` with `onDynamic` or `onDynamicAsync` for forms that change validation timing after a submit. Debounce remote validators when appropriate and preserve the typed command's server validation. [Validation](https://tanstack.com/form/latest/docs/framework/react/guides/validation), [Dynamic validation](https://tanstack.com/form/latest/docs/framework/react/guides/dynamic-validation), [Person entry example](../../../apps/web/src/features/people/person-entry.tsx)
- Present actionable errors with the existing label, description, and error associations. Preserve field editability and write locks derived from the authorized read. When TanStack Form owns validation, use the feature's `noValidate` or custom validation mode so its error display and first-invalid focus handler receive the submit. Keep `aria-invalid` in step with errors shown to the user. [Profile form example](../../../apps/web/src/features/account/profile-panel.tsx)

## Submission and recovery

- Use a native form submit handler that prevents page navigation and calls `form.handleSubmit()`. Put the async workflow in the form's `onSubmit` and await the portion the handler owns. Standard Schema validates the draft. If a schema normalizes or transforms values, parse the submitted draft at the command boundary and map the parsed result to the generated request type. Use `parseAsync` or `safeParseAsync` for schemas with async refinements or transforms. [Submission handling](https://tanstack.com/form/latest/docs/framework/react/guides/submission-handling), [Standard Schema validators](https://tanstack.com/form/latest/docs/framework/react/guides/validation#standard-schema-libraries), [Person intent example](../../../apps/web/src/features/people/people.ts)
- Keep the feature's pending, rejection, and recovery states. Use the existing operation key for an uncertain outcome and retry the required readback after an acknowledged write whose result could not be read. Preserve input through recoverable errors. Verify invalid submission, a valid command, and any changed retry, focus, or pending behavior with the feature's existing checks. [Person entry example](../../../apps/web/src/features/people/person-entry.tsx), [Client integration protocol](../../../docs/client-integration.md#işlem-bütünlüğü)
