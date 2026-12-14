import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import PwaControls from "./PwaControls";

afterEach(() => vi.unstubAllGlobals());

it("offers a prompt once and hides it when installed or standalone", async () => {
  const display = new EventTarget() as MediaQueryList;
  Object.defineProperty(display, "matches", {
    configurable: true,
    value: false,
  });
  vi.stubGlobal("matchMedia", () => display);
  render(<PwaControls />);
  expect(screen.queryByRole("button")).toBeNull();
  const prompt = vi.fn().mockResolvedValue(undefined);
  const offer = () => {
    const event = Object.assign(
      new Event("beforeinstallprompt", { cancelable: true }),
      { prompt },
    );
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
  };
  offer();
  fireEvent.click(screen.getByRole("button", { name: "App installieren" }));
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button")).toBeNull();
  offer();
  act(() => {
    window.dispatchEvent(new Event("appinstalled"));
  });
  expect(screen.queryByRole("button")).toBeNull();
  offer();
  Object.defineProperty(display, "matches", { value: true });
  act(() => {
    display.dispatchEvent(new Event("change"));
  });
  expect(screen.queryByRole("button")).toBeNull();
});

it("explains the backend requirement offline and recovers online", () => {
  render(<PwaControls />);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Zum Lernen brauchst du eine Verbindung zum Backend",
  );
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(screen.queryByRole("status")).toBeNull();
});
