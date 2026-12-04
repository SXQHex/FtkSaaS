import { createFileRoute, redirect } from "@tanstack/react-router";
import { completeCallback, capturedCallback } from "../features/auth/callback";
import { CallbackPage } from "../features/auth/callback-page";

export const Route = createFileRoute("/auth/callback")({
  staleTime: Infinity,
  loader: async ({ context }) => {
    let destination: string;
    try {
      destination = await completeCallback(capturedCallback(), context.queryClient);
    } catch {
      return null;
    }
    if (destination === "/account")
      throw redirect({
        to: "/account",
        replace: true,
        state: (current) => ({ ...current, chooseWorkspace: true }),
      });
    throw redirect({ href: destination, replace: true });
  },
  component: CallbackPage,
  errorComponent: CallbackPage,
});
