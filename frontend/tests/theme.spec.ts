import { expect, test } from "@playwright/test";

// Browser tests run on both the desktop and mobile projects.
test("theme selection works offline, persists, and follows System", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/api/**", (route) => route.abort());
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: /Einstellungen/ }).click();
  const selector = page.getByLabel("Farbschema");
  await expect(selector).toHaveValue("system");
  await selector.selectOption("light");
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(root).toHaveCSS("background-color", "rgb(247, 248, 243)");
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: /Einstellungen/ }).click();
  await expect(selector).toHaveValue("light");
  await selector.selectOption("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  await expect(root).toHaveCSS("background-color", "rgb(22, 26, 28)");
  await expect(page.getByLabel("Backend-Adresse")).toHaveCSS(
    "background-color",
    "rgb(32, 38, 40)",
  );
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
    "content",
    "#161a1c",
  );
  await selector.selectOption("system");
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveAttribute("data-theme", "dark");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("saved theme applies before React loads", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript(() =>
    localStorage.setItem("revistide.theme", "dark"),
  );
  await page.route("**/src/main.tsx", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("#root")).toBeEmpty();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});

test("dark maps, dialogs and quiz feedback retain readable surfaces", async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem("revistide.theme", "dark");
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    );
  });
  await page.route("**/api/v1/sessions/active", (route) =>
    route.fulfill({ json: null }),
  );
  await page.route("**/api/v1/collections", async (route) => {
    const response = await route.fetch();
    const collections = await response.json();
    await route.fulfill({
      json: [
        ...collections.filter((c: { builtin: boolean }) => c.builtin),
        {
          id: "theme-list",
          title: "Theme test",
          builtin: false,
          task_type: "multiple_choice",
          quiz_ready: true,
          items: [{ id: "q", question: "Hauptstadt?", answer: "Paris" }],
        },
      ],
    });
  });
  await page.goto("/");
  await expect(page.locator(".mapHost svg")).toBeVisible();
  await expect(page.locator(".map-shell")).toHaveCSS(
    "background-color",
    "rgb(25, 43, 51)",
  );
  const germany = page.locator('.mapHost [data-feature-id="de"]').first();
  await expect(germany).toHaveCSS("fill", "rgb(100, 126, 110)");
  await germany.dispatchEvent("click");
  await expect(germany).toHaveCSS("fill", "rgb(182, 203, 126)");
  await expect(page.locator(".country-info")).toContainText("Deutschland");
  await page.getByRole("button", { name: /Meine Listen/ }).click();
  await page
    .locator(".collection-card")
    .filter({
      has: page.getByRole("heading", { name: "Theme test", exact: true }),
    })
    .getByRole("button", { name: "Titelbild", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCSS(
    "background-color",
    "rgb(32, 38, 40)",
  );
  await expect(page.getByRole("dialog")).toHaveCSS(
    "color",
    "rgb(227, 234, 230)",
  );
  await page.screenshot({ path: test.info().outputPath("dark-dialog.png") });
  await page.getByRole("button", { name: "Abbrechen", exact: true }).click();

  // Use an already answered session to inspect stable success and error states.
  await page.route("**/api/v1/sessions", (route) =>
    route.fulfill({
      json: {
        id: "theme-session",
        mode: "quiz",
        region: "Welt",
        cursor: 0,
        completed: false,
        questions: [
          {
            id: "q",
            task_type: "multiple_choice",
            prompt: "Hauptstadt?",
            options: [
              { id: "a", label: "Paris" },
              { id: "b", label: "Berlin" },
            ],
            response: {
              selected: "b",
              expected: "a",
              correct: false,
              answer_label: "Paris",
            },
          },
        ],
      },
    }),
  );
  await page.getByRole("button", { name: /^▦.*Quiz|^Quiz$/ }).click();
  await page.getByRole("button", { name: /Quiz starten/ }).click();
  await expect(page.locator(".choice.correct")).toHaveCSS(
    "background-color",
    "rgb(32, 63, 48)",
  );
  await expect(page.locator(".choice.wrong")).toHaveCSS(
    "background-color",
    "rgb(69, 43, 43)",
  );
  await expect(page.locator(".feedback.failure")).toHaveCSS(
    "background-color",
    "rgb(64, 49, 38)",
  );
  await page.screenshot({ path: test.info().outputPath("dark-feedback.png") });
});
