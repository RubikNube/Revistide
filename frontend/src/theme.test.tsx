import { StrictMode } from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import App from "./App";
import { applyTheme, loadThemePreference, THEME_KEY, useTheme } from "./theme";

let dark = false;
const listeners = new Set<EventListenerOrEventListenerObject>();
function systemTheme(next: boolean) {
  dark = next;
  act(() => {
    for (const listener of listeners) {
      if (typeof listener === "function") listener(new Event("change"));
    }
  });
}
function Selector() {
  const [theme, change] = useTheme();
  return (
    <select
      aria-label="Theme"
      value={theme}
      onChange={(e) => change(e.target.value as typeof theme)}
    >
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  );
}
beforeEach(() => {
  dark = false;
  document.head.innerHTML = '<meta name="theme-color" content="#174c42">';
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      get matches() {
        return dark;
      },
      addEventListener: (
        _: string,
        listener: EventListenerOrEventListenerObject,
      ) => listeners.add(listener),
      removeEventListener: (
        _: string,
        listener: EventListenerOrEventListenerObject,
      ) => listeners.delete(listener),
    })),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  listeners.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.style.removeProperty("color-scheme");
});

describe("theme preference", () => {
  it.each([null, "invalid", '"dark"', "system"])(
    "defaults %s to System and follows system changes",
    (saved) => {
      if (saved !== null) localStorage.setItem(THEME_KEY, saved);
      expect(loadThemePreference()).toBe("system");
      const view = render(
        <StrictMode>
          <Selector />
        </StrictMode>,
      );
      expect(listeners.size).toBe(1);
      expect(document.documentElement.dataset.theme).toBe("light");
      systemTheme(true);
      expect(document.documentElement.dataset.theme).toBe("dark");
      expect(document.documentElement.style.colorScheme).toBe("dark");
      expect(
        document.querySelector('meta[name="theme-color"]'),
      ).toHaveAttribute("content", "#161a1c");
      systemTheme(false);
      expect(document.documentElement.dataset.theme).toBe("light");
      view.unmount();
      expect(listeners.size).toBe(0);
    },
  );

  it.each(["light", "dark"] as const)(
    "restores %s and ignores system changes",
    (theme) => {
      localStorage.setItem(THEME_KEY, theme);
      render(<Selector />);
      systemTheme(true);
      systemTheme(false);
      expect(document.documentElement.dataset.theme).toBe(theme);
      expect(listeners.size).toBe(0);
    },
  );

  it("switches immediately, persists, and resumes following System", async () => {
    const user = userEvent.setup();
    const view = render(<Selector />);
    await user.selectOptions(screen.getByLabelText("Theme"), "dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(listeners.size).toBe(0);
    view.unmount();
    render(<Selector />);
    expect(screen.getByLabelText("Theme")).toHaveValue("dark");
    await user.selectOptions(screen.getByLabelText("Theme"), "system");
    expect(document.documentElement.dataset.theme).toBe("light");
    systemTheme(true);
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("works without browser storage or matchMedia", async () => {
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("Unavailable");
    });
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new Error("Unavailable");
    });
    vi.stubGlobal("matchMedia", undefined);
    expect(loadThemePreference()).toBe("system");
    render(<Selector />);
    expect(document.documentElement.dataset.theme).toBe("light");
    await userEvent.selectOptions(screen.getByLabelText("Theme"), "dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("changes appearance independently of a disconnected backend and unsaved connection form", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Offline"));
    render(<App />);
    await screen.findByRole("alert");
    await userEvent.click(
      screen.getByRole("button", { name: /Einstellungen/ }),
    );
    await userEvent.type(
      screen.getByLabelText("Backend-Adresse"),
      "https://unsaved.example",
    );
    const calls = fetcher.mock.calls.length;
    await userEvent.selectOptions(screen.getByLabelText("Farbschema"), "dark");
    expect(fetcher).toHaveBeenCalledTimes(calls);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("revistide.connection")).toBeNull();
    expect(screen.getByLabelText("Backend-Adresse")).toHaveValue(
      "https://unsaved.example",
    );
  });
});

const bootstrap = readFileSync("index.html", "utf8").match(
  /<script>([\s\S]*?)<\/script>/,
)![1];
it.each([null, "invalid", "light", "dark", "system"])(
  "first-paint initialization matches runtime for %s",
  (saved) => {
    if (saved !== null) localStorage.setItem(THEME_KEY, saved);
    for (const systemDark of [false, true]) {
      dark = systemDark;
      // Execute the actual classic head script, without mounting React.
      window.eval(bootstrap);
      const firstTheme = document.documentElement.dataset.theme;
      const firstColor = document
        .querySelector('meta[name="theme-color"]')
        ?.getAttribute("content");
      applyTheme(loadThemePreference());
      expect(document.documentElement.dataset.theme).toBe(firstTheme);
      expect(
        document.querySelector('meta[name="theme-color"]'),
      ).toHaveAttribute("content", firstColor);
    }
  },
);
