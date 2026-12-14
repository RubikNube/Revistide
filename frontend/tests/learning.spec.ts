import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { MultipleChoiceInput } from "../src/types";
const example = JSON.parse(
  readFileSync(
    new URL("../../examples/collection.json", import.meta.url),
    "utf8",
  ),
) as MultipleChoiceInput;

test("learn, import, edit, answer, reload and repeat on desktop and mobile", async ({
  page,
  request,
}, info) => {
  const previous = await request.get(
    "http://127.0.0.1:3101/api/v1/sessions/active",
    { headers: { Authorization: "Bearer e2e-token" } },
  );
  const active = await previous.json();
  if (active)
    await request.delete(`http://127.0.0.1:3101/api/v1/sessions/${active.id}`, {
      headers: { Authorization: "Bearer e2e-token" },
    });
  // Each project shares the temporary backend; remove prior lists and finish
  // any country corrections so this project's review queue is independent.
  const headers = { Authorization: "Bearer e2e-token" };
  const collections = await (
    await request.get("http://127.0.0.1:3101/api/v1/collections", { headers })
  ).json();
  const countryCatalog = collections.find(
    (c: { builtin: boolean }) => c.builtin,
  ).items as { code: string; name: string }[];
  for (const collection of collections) {
    if (!collection.builtin)
      await request.delete(
        `http://127.0.0.1:3101/api/v1/collections/${collection.id}`,
        { headers },
      );
  }
  for (let round = 0; round < 3; round++) {
    const progress = await (
      await request.get("http://127.0.0.1:3101/api/v1/progress", { headers })
    ).json();
    if (!progress.available_reviews) break;
    const review = await (
      await request.post("http://127.0.0.1:3101/api/v1/sessions", {
        headers,
        data: { mode: "review" },
      })
    ).json();
    for (const q of review.questions) {
      const country = countryCatalog.find(
        (c) => q.prompt === `Wo liegt ${c.name}?`,
      )!;
      expect(country).toBeTruthy();
      await request.post(
        `http://127.0.0.1:3101/api/v1/sessions/${review.id}/answers`,
        { headers, data: { question_id: q.id, selected: country.code } },
      );
      await request.post(
        `http://127.0.0.1:3101/api/v1/sessions/${review.id}/next`,
        { headers, data: { question_id: q.id } },
      );
    }
  }
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Länder und Fragenlisten" }),
  ).toBeVisible();
  await expect(page.locator(".mapHost svg")).toBeVisible();
  // Native tap highlights paint a country's bounding rectangle on touch screens.
  for (const selector of [".country", ".marker", ".marker-dot"]) {
    await expect(page.locator(`.mapHost ${selector}`).first()).toHaveCSS(
      "-webkit-tap-highlight-color",
      "rgba(0, 0, 0, 0)",
    );
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.locator('[data-country="de"]').first().dispatchEvent("click");
  await expect(page.locator(".country-info")).toContainText("Deutschland");
  await expect(page.locator(".country-info a")).toHaveAttribute(
    "href",
    "https://de.wikipedia.org/wiki/Deutschland",
  );
  await expect(page.locator(".country-details")).toContainText("Berlin");
  await expect(page.locator(".country-details")).toContainText("357.114 km²");
  await expect(page.locator(".country-details")).toContainText("(2019)");
  const flag = page.getByRole("img", { name: "Flagge: Deutschland" });
  await expect(flag).toBeVisible();
  await expect
    .poll(() => flag.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  const cardBox = await page.locator(".country-info").boundingBox();
  const mapBox = await page.locator(".map-shell").boundingBox();
  if (info.project.name === "desktop")
    expect(cardBox!.x + cardBox!.width).toBeLessThan(mapBox!.x);
  else {
    expect(mapBox!.y + mapBox!.height).toBeLessThan(cardBox!.y);
    expect(cardBox!.height).toBeLessThan(330);
    const flagBox = await flag.boundingBox();
    const nameBox = await page.locator(".country-identity").boundingBox();
    expect(flagBox!.x + flagBox!.width).toBeLessThan(nameBox!.x);
  }
  await page.screenshot({
    path: info.outputPath("lernen.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Länderinformationen schließen" })
    .click();
  await expect(page.locator(".country-info")).toContainText(
    "Welches Land interessiert dich?",
  );
  await expect(page.locator('[data-country="de"].is-selected')).toHaveCount(0);
  // Small-country markers use the same card and keyboard selection.
  await page.locator('[data-country="ad"]').first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".country-info h3")).toHaveText("Andorra");
  await page.getByLabel("Region").selectOption("Europa");
  await expect(page.locator(".country-info h3")).toHaveText(
    "Welches Land interessiert dich?",
  );

  await page.getByRole("button", { name: "Meine Listen" }).click();
  await page.getByRole("button", { name: "JSON importieren" }).click();
  const title = `Europa ${info.project.name}`;
  await page
    .getByLabel("JSON-Inhalt")
    .fill(JSON.stringify({ ...example, title }));
  await page
    .getByRole("button", { name: "Liste importieren", exact: true })
    .click();
  const card = page
    .locator(".collection-card")
    .filter({ has: page.getByRole("heading", { name: title }) });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Bearbeiten" }).click();
  await page.getByLabel("Name der Liste").fill(`${title} bearbeitet`);
  await page.getByRole("button", { name: "Liste speichern" }).click();
  const updated = page.locator(".collection-card").filter({
    has: page.getByRole("heading", { name: `${title} bearbeitet` }),
  });
  await updated.getByRole("button", { name: "Lernen", exact: true }).click();
  await expect(page.locator(".learn-item")).toHaveCount(4);
  await page.getByRole("button", { name: "Zum Quiz" }).click();
  await page.getByRole("button", { name: "Quiz starten" }).click();
  await expect(page.locator(".choice")).toHaveCount(4);
  await expect(page.locator(".question-continue")).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Auf Wikipedia weiterlesen" }),
  ).toHaveCount(0);
  const question = await page.locator(".question-heading h2").innerText();
  const correct = example.items.find(
    (item) => item.question === question,
  )!.answer;
  const wrong = page.locator(".choice").filter({ hasNotText: correct }).first();
  await wrong.click();
  await expect(page.locator(".feedback")).toContainText("Richtige Antwort:");
  await expect(page.locator(".quiz-actions .question-continue")).toHaveText(
    "Weiter",
  );
  await page.screenshot({ path: info.outputPath("quiz.png"), fullPage: true });
  await page.reload();
  await expect(page.locator(".feedback")).toContainText("Richtige Antwort:");
  if (info.project.name === "mobile") {
    await page.locator(".choice").last().scrollIntoViewIfNeeded();
    await expect(page.locator(".question-continue")).toBeInViewport({
      ratio: 1,
    });
  }
  await page.getByRole("button", { name: "Weiter" }).click();
  await expect(page.locator(".round-meta")).toContainText("2 / 4");
  await page.getByRole("button", { name: "Runde beenden" }).click();
  await page.getByRole("button", { name: /^Wiederholen/ }).click();
  await page.getByRole("button", { name: "Wiederholung starten" }).click();
  await expect(page.locator(".question-heading h2")).toHaveText(question);
  await page.locator(".choice").filter({ hasText: correct }).click();
  await expect(page.locator(".feedback")).toContainText("Richtig");
  await expect(page.locator(".quiz-actions .question-continue")).toHaveText(
    "Ergebnis ansehen",
  );
  await page.getByRole("button", { name: "Ergebnis ansehen" }).click();
  await expect(page.locator(".results")).toContainText("Ergebnis");

  // Country quiz: actual drag must not submit an answer; keyboard activation must.
  await page.getByRole("button", { name: "Quiz", exact: true }).click();
  await page.getByLabel("Thema").selectOption("countries");
  await page.getByLabel("Region").selectOption("Europa");
  await page.getByRole("button", { name: "Quiz starten" }).click();
  const svg = page.locator(".mapHost svg");
  await expect(svg).toBeVisible();
  if (info.project.name === "mobile") {
    const header = await page.locator(".quiz-header").boundingBox();
    expect(header!.height).toBeLessThan(125);
    await expect(
      page.getByRole("button", { name: "Vergrößern" }),
    ).toBeInViewport();
    await expect(page.locator(".round-meta")).toBeInViewport();
    await page.screenshot({ path: info.outputPath("country-question.png") });
  }
  const before = await svg.getAttribute("viewBox");
  await page.getByRole("button", { name: "Vergrößern" }).click();
  await expect(svg).not.toHaveAttribute("viewBox", before!);
  const box = await svg.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box!.x + box!.width / 2 + 50,
    box!.y + box!.height / 2 + 30,
    { steps: 5 },
  );
  await page.mouse.up();
  await expect(page.locator(".feedback")).toHaveCount(0);
  if (info.project.name === "mobile") {
    const cdp = await page.context().newCDPSession(page);
    const x = box!.x + box!.width / 2,
      y = box!.y + box!.height / 2;
    const beforePinch = await svg.getAttribute("viewBox");
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: x - 25, y, id: 1 },
        { x: x + 25, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: x - 55, y, id: 1 },
        { x: x + 55, y, id: 2 },
      ],
    });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await expect(svg).not.toHaveAttribute("viewBox", beforePinch!);
    await expect(page.locator(".feedback")).toHaveCount(0);
  }
  await page.locator('[data-country="de"]').first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".feedback")).toBeVisible();
  await expect(page.locator(".quiz-header .feedback")).toBeVisible();
  const continuation = page.getByRole("button", {
    name: "Weiter",
    exact: true,
  });
  await expect(continuation).toBeInViewport();
  await expect(page.locator(".quiz-actions .question-continue")).toHaveCount(1);
  await expect(page.locator(".quiz-task .feedback")).toHaveCount(0);
  if (info.project.name === "mobile") {
    // The pinned header stays visible while the map scrolls behind it.
    await expect(page.locator(".feedback")).toBeInViewport();
  } else {
    const feedbackBox = await page.locator(".feedback").boundingBox();
    const answeredMapBox = await page.locator(".map-shell").boundingBox();
    expect(feedbackBox!.y + feedbackBox!.height).toBeLessThanOrEqual(
      answeredMapBox!.y,
    );
  }
  await page.locator('[data-country="de"]').first().dispatchEvent("click");
  await expect(page.locator(".country-info h3")).toHaveText("Deutschland");
  await expect(continuation).toBeInViewport();
  await continuation.click();
  await expect(page.locator(".round-meta")).toContainText("2 / 10");
  await expect(page.locator(".feedback")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
  const stats = await request.get("http://127.0.0.1:3101/api/v1/progress", {
    headers: { Authorization: "Bearer e2e-token" },
  });
  expect(stats.ok()).toBe(true);
  expect((await stats.json()).attempts).toBeGreaterThanOrEqual(3);
});
