import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { expect, it, vi } from "vitest";
import { i18n } from "../../i18n";
import common from "../../locales/tr/common.json";
import { LeadCommandNotice } from "../leads/lead-command-notice";
import { EventCommandNotice } from "./event-command-notice";

it.each([
  [EventCommandNotice, common.events.commandStates["saved-unread"]],
  [LeadCommandNotice, common.leads.commandStates["saved-unread"]],
] as const)(
  "renders the acknowledged read-only recovery state without a writer retry (%s)",
  async (Notice, message) => {
    const command = {
      state: "saved-unread" as const,
      planLimit: undefined,
      busy: false,
      retry: vi.fn(async () => {}),
      readReceipt: vi.fn(async () => {}),
    };
    render(
      <I18nextProvider i18n={i18n}>
        <Notice command={command} onReload={vi.fn()} />
      </I18nextProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(message);
    expect(
      screen.queryByRole("button", { name: common.studio.retrySameRequest }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: common.finance.readResult }));
    expect(command.readReceipt).toHaveBeenCalledTimes(1);
    expect(command.retry).not.toHaveBeenCalled();
  },
);
