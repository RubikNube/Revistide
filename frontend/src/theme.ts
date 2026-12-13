import { useEffect, useState } from "react";

export type ThemePreference = "light" | "dark" | "system";
export const THEME_KEY = "revistide.theme";
const SYSTEM_QUERY = "(prefers-color-scheme: dark)";

export function loadThemePreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage can be disabled; the current visit still supports theme changes.
  }
  return "system";
}

export function applyTheme(preference: ThemePreference) {
  const dark =
    preference === "dark" ||
    (preference === "system" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia(SYSTEM_QUERY).matches);
  const theme = dark ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#161a1c" : "#174c42");
}

export function useTheme() {
  const [preference, setPreference] = useState(loadThemePreference);
  useEffect(() => {
    applyTheme(preference);
    if (preference !== "system" || typeof window.matchMedia !== "function")
      return;
    const media = window.matchMedia(SYSTEM_QUERY);
    const update = () => applyTheme("system");
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [preference]);

  function changeTheme(next: ThemePreference) {
    setPreference(next);
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Keep the user's choice in memory when persistence is unavailable.
    }
  }
  return [preference, changeTheme] as const;
}
