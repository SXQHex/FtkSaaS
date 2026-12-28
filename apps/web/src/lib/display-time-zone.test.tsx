import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  DisplayTimeZone,
  useDisplayDateTimeFormat,
  useReadyDisplayTimeZone,
} from "./display-time-zone";

function Clock() {
  const display = useDisplayDateTimeFormat();
  return (
    <time>
      {display({
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/Istanbul",
      }).format(new Date("2026-02-23T22:26:39Z"))}
    </time>
  );
}

it("reformats mounted timestamp displays when the account timezone changes", () => {
  const { rerender } = render(
    <DisplayTimeZone value="America/New_York">
      <Clock />
    </DisplayTimeZone>,
  );
  expect(screen.getByText("23 Şub 2026 17:26")).toBeVisible();

  rerender(
    <DisplayTimeZone value="Asia/Tokyo">
      <Clock />
    </DisplayTimeZone>,
  );
  expect(screen.getByText("24 Şub 2026 07:26")).toBeVisible();
});

it("waits for the account timezone before using a fallback calendar boundary", () => {
  function CalendarZone() {
    return <output>{useReadyDisplayTimeZone("Europe/Istanbul") ?? "Bekleniyor"}</output>;
  }

  const { rerender } = render(
    <DisplayTimeZone value={null}>
      <CalendarZone />
    </DisplayTimeZone>,
  );
  expect(screen.getByText("Bekleniyor")).toBeVisible();

  rerender(
    <DisplayTimeZone value="America/New_York">
      <CalendarZone />
    </DisplayTimeZone>,
  );
  expect(screen.getByText("America/New_York")).toBeVisible();

  rerender(<CalendarZone />);
  expect(screen.getByText("Europe/Istanbul")).toBeVisible();
});
