import { expect, test } from "@playwright/test";
import type { Collection, Country, Progress, Session } from "../src/types";

test("saves typed style, retries, resumes, reviews in the original style and switches to multiple choice", async ({
  page,
  request,
}, info) => {
  const headers = { Authorization: "Bearer e2e-token" };
  const api = "http://127.0.0.1:3101/api/v1";
  const collections: Collection[] = await (
    await request.get(`${api}/collections`, { headers })
  ).json();
  for (const collection of collections) {
    if (!collection.builtin)
      await request.delete(`${api}/collections/${collection.id}`, { headers });
  }
  const active = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });
  // The projects share a temporary backend. Finish country corrections left
  // by other scenarios so this scenario's review contains only its own question.
  const countries = collections.find((collection) => collection.builtin)!
    .items as Country[];
  for (let round = 0; round < 3; round++) {
    const progress: Progress = await (
      await request.get(`${api}/progress`, { headers })
    ).json();
    if (!progress.available_reviews) break;
    const review: Session = await (
      await request.post(`${api}/sessions`, {
        headers,
        data: { mode: "review" },
      })
    ).json();
    for (const question of review.questions) {
      const country = countries.find(
        (country) => question.prompt === `Wo liegt ${country.name}?`,
      );
      expect(country).toBeDefined();
      expect(
        (
          await request.post(`${api}/sessions/${review.id}/answers`, {
            headers,
            data: { question_id: question.id, selected: country!.code },
          })
        ).ok(),
      ).toBe(true);
      await request.post(`${api}/sessions/${review.id}/next`, {
        headers,
        data: { question_id: question.id },
      });
    }
  }
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Meine Listen/ }).click();
  await page.getByRole("button", { name: /Neue Liste/ }).click();
  const title = `Getippte Antworten ${info.project.name}`;
  await page.getByLabel("Name der Liste").fill(title);
  await expect(page.getByLabel("Antwortstil")).toHaveValue("multiple_choice");
  await page.getByLabel("Antwortstil").selectOption("typed");
  await page
    .locator(".item-editor")
    .nth(1)
    .getByRole("button", { name: "Frage entfernen" })
    .click();
  await page
    .getByRole("textbox", { name: "Frage", exact: true })
    .fill("Hauptstadt Deutschlands?");
  await page.getByLabel("Richtige Antwort").fill("Berlin");
  await page.getByRole("button", { name: "Liste speichern" }).click();
  const card = page
    .locator(".collection-card")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await card.getByRole("button", { name: "Lernen", exact: true }).click();
  await page.getByRole("button", { name: "Zum Quiz" }).click();
  await page.getByRole("button", { name: "Quiz starten" }).click();
  await expect(page.locator(".choice")).toHaveCount(0);
  await page.getByLabel("Deine Antwort").fill("Hamburg");
  await page.route("**/api/v1/sessions/*/answers", (route) => route.abort(), {
    times: 1,
  });
  await page.getByRole("button", { name: "Antwort prüfen" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Backend nicht erreichbar",
  );
  await expect(page.getByLabel("Deine Antwort")).toHaveValue("Hamburg");
  await page.getByRole("button", { name: "Antwort erneut speichern" }).click();
  await expect(page.locator(".feedback")).toContainText("Richtige Antwort:");
  await page.reload();
  await expect(page.getByLabel("Deine Antwort")).toHaveValue("Hamburg");
  await expect(page.locator(".feedback")).toContainText("Berlin");
  await page.getByRole("button", { name: "Ergebnis ansehen" }).click();

  await page.getByRole("button", { name: /Meine Listen/ }).click();
  await card.getByRole("button", { name: "Bearbeiten" }).click();
  await expect(page.getByLabel("Antwortstil")).toHaveValue("typed");
  await page.getByLabel("Antwortstil").selectOption("multiple_choice");
  await page.getByRole("button", { name: "Liste speichern" }).click();
  await page.getByRole("button", { name: /^Wiederholen/ }).click();
  await page.getByRole("button", { name: "Wiederholung starten" }).click();
  await expect(page.getByLabel("Deine Antwort")).toHaveValue("");
  await page.getByLabel("Deine Antwort").fill("  BERLNI  ");
  await page.getByLabel("Deine Antwort").press("Enter");
  await expect(page.locator(".feedback")).toContainText("Richtig!");
  await expect(page.locator(".feedback")).toContainText("Berlin");
  await expect(page.locator(".results")).toBeVisible();

  await page.getByRole("button", { name: /Meine Listen/ }).click();
  await card.getByRole("button", { name: "Bearbeiten" }).click();
  await page.getByRole("button", { name: "Frage hinzufügen" }).click();
  await page
    .getByRole("textbox", { name: "Frage", exact: true })
    .nth(1)
    .fill("Hauptstadt Frankreichs?");
  await page.getByLabel("Richtige Antwort").nth(1).fill("Paris");
  await page.getByRole("button", { name: "Liste speichern" }).click();
  await card.getByRole("button", { name: "Lernen", exact: true }).click();
  await page.getByRole("button", { name: "Zum Quiz" }).click();
  await page.getByRole("button", { name: "Quiz starten" }).click();
  await expect(page.locator(".choice")).toHaveCount(2);
  await expect(page.getByLabel("Deine Antwort")).toHaveCount(0);
  const savedCollections: Collection[] = await (
    await request.get(`${api}/collections`, { headers })
  ).json();
  const saved = savedCollections.find(
    (collection) => collection.title === title,
  )!;
  await request.delete(`${api}/collections/${saved.id}`, { headers });
});
