import type { Page } from "@playwright/test";
import type { AccountInvitationView, SuccessAccountInvitationGet } from "@ftksaas/api-contracts";

const trace = "019a7b00-0000-7000-8000-000000000001";

/** Answers the public invitation read; change `view` during a test to move to another state. */
export async function mockInvitation(page: Page, overrides: Partial<AccountInvitationView> = {}) {
  const invitation = {
    view: {
      email: "fixture@example.invalid",
      organization_name: "Fixture Studio",
      center_name: "Fixture Center",
      roles: [],
      expires_at: "2099-01-01T00:00:00Z",
      account_state: "sign_in_required",
      ...overrides,
    } as AccountInvitationView | null,
  };
  await page.route("**/functions/v1/backend-v1/account_invitation_get_v1", (route) =>
    invitation.view
      ? route.fulfill({
          json: {
            ok: true,
            data: invitation.view,
            trace_id: trace,
          } satisfies SuccessAccountInvitationGet,
        })
      : route.fulfill({
          status: 409,
          json: {
            ok: false,
            error: { code: "INVITATION_UNAVAILABLE", retryable: false, trace_id: trace },
          },
        }),
  );
  return invitation;
}
