import { expect, test } from "@playwright/test";
import type { Session } from "../src/types";

for (const answerStyle of ["multiple_choice", "typed"] as const) {
  test(`continuation stays with a long question after a ${answerStyle} answer`, async ({
    page,
  }, info) => {
    const prompt =
      "Wie viele Einwohner hatte Australien ungefähr im Jahr 2019? Wähle die damalige Einwohnerzahl für das gesamte Land.";
    const question = {
      id: "population",
      task_type: answerStyle === "typed" ? "multiple_choice" : "population",
      answer_style: answerStyle,
      prompt,
      options: [
        { id: "a", label: "25000000" },
        { id: "b", label: "6300000" },
        { id: "c", label: "13000000" },
        { id: "d", label: "3200000" },
      ],
      response: null,
    };
    const session: Session = {
      id: "continuation",
      mode: answerStyle === "typed" ? "review" : "quiz",
      region: "Welt",
      cursor: 0,
      completed: false,
      questions: [question, { ...question, id: "second" }],
    };
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.route("**/api/v1/sessions/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith("/answers")) {
        session.questions[0].response = {
          selected: "b",
          correct: false,
          expected: "a",
          answer_label: "25.000.000",
          description: "Zusätzliche Informationen zur Einwohnerzahl. ".repeat(
            80,
          ),
          wikipedia_url: "https://de.wikipedia.org/wiki/Australien",
        };
      } else if (path.endsWith("/next")) {
        session.cursor = 1;
      }
      await route.fulfill({ json: session });
    });
    await page.goto("/");
    const continuation = page.locator(".question-heading .question-continue");
    await expect(page.getByRole("heading", { name: prompt })).toBeVisible();
    await expect(continuation).toHaveCount(0);
    if (answerStyle === "typed") {
      await page.getByLabel("Deine Antwort", { exact: true }).fill("6300000");
      await page.getByRole("button", { name: "Antwort prüfen" }).click();
    } else {
      await page.locator(".choice").nth(1).click();
    }
    await expect(continuation).toHaveText("Weiter");
    await page.reload();
    await expect(continuation).toHaveText("Weiter");
    await page
      .getByRole("link", { name: "Auf Wikipedia weiterlesen" })
      .scrollIntoViewIfNeeded();
    if (info.project.name === "mobile") {
      await expect(continuation).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("heading", { name: prompt })).toBeInViewport({
        ratio: 1,
      });
    }
    await continuation.click();
    await expect(page.locator(".round-meta")).toContainText("2 / 2");
    await expect(continuation).toHaveCount(0);
    await expect(page.getByRole("heading", { name: prompt })).toBeFocused();
  });
}
