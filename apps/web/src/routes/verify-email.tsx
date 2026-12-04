import { createFileRoute } from "@tanstack/react-router";
import { VerifyEmailPage } from "../features/auth/verify-email-page";
import { readEmailConfirmation } from "../features/auth/verification";

export const Route = createFileRoute("/verify-email")({
  loader: ({ context }) => readEmailConfirmation(context.queryClient),
  component: VerifyEmailPage,
});
