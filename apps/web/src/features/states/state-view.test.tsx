import { act, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, it, vi } from "vitest";
import { i18n } from "../../i18n";
import { StateView } from "./state-view";

it("shows the indeterminate skeleton only after 400 ms of continued loading", () => {
  vi.useFakeTimers();
  const view = (kind: "loading" | "empty") => (
    <I18nextProvider i18n={i18n}>
      <StateView kind={kind} loadingDelayMs={400} showLoadingHeading={false} />
    </I18nextProvider>
  );
  const progress = () => screen.queryByRole("progressbar", { name: "Yükleniyor" });
  try {
    const screenView = render(view("loading"));
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(progress()).not.toBeInTheDocument();

    screenView.rerender(view("empty"));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(progress()).not.toBeInTheDocument();

    screenView.rerender(view("loading"));
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(progress()).not.toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(progress()).toBeVisible();
    expect(progress()).not.toHaveAttribute("aria-valuenow");
  } finally {
    vi.useRealTimers();
  }
});
