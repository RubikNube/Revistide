import { test, expect } from "@playwright/test";
import type { Session } from "../src/types";

test("Alle Themen includes all sources and resumes with the chosen length", async ({
  page,
  request,
}) => {
  const api = "http://127.0.0.1:3101/api/v1";
  const headers = { Authorization: "Bearer e2e-token" };
  const active = await (
    await request.get(api + "/sessions/active", { headers })
  ).json();
  if (active) await request.delete(api + "/sessions/" + active.id, { headers });
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Quiz").click();
  const source = page.getByRole("combobox", { name: "Thema", exact: true });
  const count = page.getByRole("spinbutton", { name: "Anzahl der Fragen" });
  await expect(count).toHaveValue("10");
  await source.selectOption("all");
  await expect(page.getByLabel("Spielmodus")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Region" })).toHaveCount(0);
  await count.fill("1");
  await expect(button("Quiz starten")).toBeDisabled();
  await count.fill("25");
  const started = page.waitForResponse(
    (r) => r.url().endsWith("/sessions") && r.request().method() === "POST",
  );
  await button("Quiz starten").click();
  const session: Session = await (await started).json();
  expect(session.all_collections).toBe(true);
  expect(session.questions).toHaveLength(25);
  const sources = session.questions.map((q) => q.collection_id);
  expect(sources).toEqual(
    expect.arrayContaining([
      "countries",
      "pack-usa",
      "pack-bayern",
      "pack-faroe",
      "pack-mv",
      "pack-gb",
    ]),
  );
  await page.reload();
  await expect(page.locator(".question-heading h2")).toHaveText(
    session.questions[0].prompt,
  );
  await expect(page.locator(".question-heading .eyebrow")).toContainText("·");
  await button("Runde beenden").click();
  await expect(source).toHaveValue("all");
  await expect(count).toHaveValue("25");
});
