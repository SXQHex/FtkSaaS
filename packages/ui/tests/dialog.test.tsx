import { expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SheetContent, SheetTrigger, SheetTitle, SheetDescription } from "../src/components/sheet";
import { Button } from "../src/components/button";
test("mobile menu opens by keyboard, closes with Escape, and returns focus", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ],
  });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  // Testing Library schedules its own cleanup timer after each keyboard action.
  vi.setTimerTickMode("nextTimerAsync");
  const user = userEvent.setup({
    advanceTimers: (delay) => {
      vi.advanceTimersByTime(delay);
    },
  });
  render(
    <SheetTrigger>
      <Button>Menüyü aç</Button>
      <SheetContent>
        <SheetTitle>Gezinme</SheetTitle>
        <SheetDescription>Uygulama bölümleri</SheetDescription>
      </SheetContent>
    </SheetTrigger>,
  );
  await user.tab();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("dialog", { name: "Gezinme" })).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Menüyü aç" })).toHaveFocus();
  });
});
