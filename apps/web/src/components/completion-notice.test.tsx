import "../i18n";
import { useEffect, useState } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearCompletionNotice,
  showCompletionNotice,
  useCompletion,
} from "../lib/completion-notice";
import { CompletionNotice, PendingButton } from "./completion-notice";

/** Sonner bildirimi bir sonraki turda çizer, kapanan bildirimi kısa bir geçişten sonra kaldırır. */
const settle = () => {
  act(() => void vi.advanceTimersByTime(50));
  act(() => void vi.advanceTimersByTime(250));
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  act(clearCompletionNotice);
  vi.useRealTimers();
});

function Panel({ message, onClose }: { message?: string; onClose: () => void }) {
  useCompletion(message, onClose);
  return null;
}

it("doğrulanan işi bir kez bildirir, paneli kapatır ve 2,6 saniye sonra kaybolur", () => {
  const close = vi.fn();
  const view = (message?: string) => (
    <>
      <CompletionNotice hidden={false} />
      <Panel message={message} onClose={() => close()} />
    </>
  );
  const { rerender } = render(view());
  expect(close).not.toHaveBeenCalled();
  rerender(view("Belge yayınlandı"));
  rerender(view("Belge yayınlandı"));
  act(() => void vi.advanceTimersByTime(0));
  expect(screen.getByText("Belge yayınlandı")).toBeVisible();
  expect(close).toHaveBeenCalledTimes(1);
  act(() => void vi.advanceTimersByTime(2_599));
  expect(screen.getByText("Belge yayınlandı")).toBeVisible();
  act(() => void vi.advanceTimersByTime(1));
  settle();
  expect(screen.queryByText("Belge yayınlandı")).toBeNull();
});

it("sayfa kilidi aynı anda kalkınca paneli yine kapatır", () => {
  function LockedPanel(props: {
    message?: string;
    onLockChange: (value: boolean) => void;
    onClose: () => void;
  }) {
    const { message, onLockChange, onClose } = props;
    useEffect(() => onLockChange(!message), [message, onLockChange]);
    useCompletion(message, onClose);
    return <p>Panel açık</p>;
  }
  function Page({ message }: { message?: string }) {
    const [locked, setLocked] = useState(true);
    const [open, setOpen] = useState(true);
    if (!open) return null;
    return (
      <LockedPanel
        message={message}
        onLockChange={setLocked}
        onClose={() => {
          if (!locked) setOpen(false);
        }}
      />
    );
  }
  const { rerender } = render(<Page />);
  expect(screen.getByText("Panel açık")).toBeVisible();
  rerender(<Page message="Kaydedildi" />);
  expect(screen.queryByText("Panel açık")).toBeNull();
});

it("yeni bildirim öncekinin yerine geçer ve kendi süresini kullanır", () => {
  render(<CompletionNotice hidden={false} />);
  act(() => showCompletionNotice("Birinci"));
  act(() => void vi.advanceTimersByTime(0));
  act(() => void vi.advanceTimersByTime(2_000));
  act(() => showCompletionNotice("İkinci"));
  settle();
  expect(screen.queryByText("Birinci")).toBeNull();
  act(() => void vi.advanceTimersByTime(2_000));
  expect(screen.getByText("İkinci")).toBeVisible();
});

it("özel içerik gizlenince bildirimi siler ve geri getirmez", () => {
  const { rerender } = render(<CompletionNotice hidden={false} />);
  act(() => showCompletionNotice("Sentetik kişi kaydedildi"));
  settle();
  expect(screen.getByRole("status")).toHaveTextContent("Sentetik kişi kaydedildi");
  rerender(<CompletionNotice hidden />);
  rerender(<CompletionNotice hidden={false} />);
  settle();
  expect(screen.queryByText("Sentetik kişi kaydedildi")).toBeNull();
});

it("art arda gelen aynı sonuçta tek bildirim durur ve süre baştan başlar", () => {
  render(<CompletionNotice hidden={false} />);
  act(() => showCompletionNotice("Kaydedildi"));
  act(() => void vi.advanceTimersByTime(2_000));
  act(() => showCompletionNotice("Kaydedildi"));
  act(() => void vi.advanceTimersByTime(0));
  expect(screen.getAllByRole("status")).toHaveLength(1);
  expect(screen.queryByRole("region")).toBeNull();
  act(() => void vi.advanceTimersByTime(2_599));
  expect(screen.getByRole("status")).toBeVisible();
});

it("kapanmakta olan bildirimin ardından geleni kaybetmez", () => {
  render(<CompletionNotice hidden={false} />);
  act(() => showCompletionNotice("Birinci"));
  act(() => void vi.advanceTimersByTime(0));
  act(() => void vi.advanceTimersByTime(2_600));
  act(() => showCompletionNotice("İkinci"));
  act(() => void vi.advanceTimersByTime(0));
  act(() => void vi.advanceTimersByTime(1_000));
  expect(screen.getByRole("status")).toHaveTextContent("İkinci");
});

it("başarısız sonucu başarı işaretiyle göstermez", () => {
  render(<CompletionNotice hidden={false} />);
  act(() => showCompletionNotice("Adres kopyalanamadı", "error"));
  settle();
  expect(screen.getByRole("status").closest("[data-type]")).toHaveAttribute("data-type", "error");
});

it("süren işte odağı korur, ikinci basışı almaz ve bekleme işaretini adlandırır", () => {
  const press = vi.fn();
  const { rerender } = render(
    <PendingButton pending={false} onPress={press}>
      Yayınla
    </PendingButton>,
  );
  const button = screen.getByRole("button", { name: "Yayınla" });
  act(() => button.focus());
  rerender(
    <PendingButton pending isDisabled onPress={press}>
      Yayınla
    </PendingButton>,
  );
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute("aria-disabled", "true");
  expect(button).toHaveAccessibleName("Yayınla İşlem sürüyor");
  act(() => button.click());
  expect(press).not.toHaveBeenCalled();
});
