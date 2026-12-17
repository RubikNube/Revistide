import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Country, Session, GeoFeature } from "../src/types";
const api = "http://127.0.0.1:3101/api/v1";
const headers = { Authorization: "Bearer e2e-token" };
const countries = JSON.parse(
  readFileSync("public/data/countries.json", "utf8"),
) as Country[];
const featurePools = Object.fromEntries(
  ["rivers", "mountains", "marine", "lake", "cities"].map((name) => [
    name,
    JSON.parse(readFileSync(`public/data/${name}.json`, "utf8")) as {
      code: string;
      name: string;
    }[],
  ]),
);

test("plays all Welt topics with the appropriate interaction and restores mixed rounds", async ({
  page,
  request,
}, info) => {
  const active = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.goto("/");
  await page.getByRole("button", { name: /^Quiz/ }).click();
  await page
    .getByRole("combobox", { name: "Thema", exact: true })
    .selectOption("countries");
  for (const topic of [
    "capital",
    "flag",
    "population",
    "river",
    "mountain",
    "marine",
    "lake",
    "city",
    "mixed",
  ]) {
    await page.getByLabel("Spielmodus").selectOption(topic);
    if (topic === "marine")
      await expect(
        page.getByRole("combobox", { name: "Region", exact: true }),
      ).toHaveCount(0);
    const started = page.waitForResponse(
      (response) =>
        response.url().endsWith("/sessions") &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Quiz starten" }).click();
    const session = (await (await started).json()) as Session;
    const q = session.questions[0];
    await expect(
      page.getByRole("heading", { name: q.prompt, exact: true }),
    ).toBeVisible();
    if (topic === "mixed") {
      await page.reload();
      await expect(
        page.getByRole("heading", { name: q.prompt, exact: true }),
      ).toBeVisible();
    }
    let selected: string;
    const country = countries.find((c) =>
      q.topic === "flag"
        ? c.flag === q.flag
        : q.topic === "capital"
          ? q.prompt === `Zu welchem Land gehört ${c.capitals.join(" · ")}?`
          : q.prompt === `Wo liegt ${c.name}?` ||
            q.prompt ===
              `Wie viele Einwohner hat ${c.name} ungefähr (${c.populationYear})?`,
    );
    if (q.topic === "population") {
      expect(country).toBeDefined();
      const rounded =
        Math.round(
          country!.population /
            10 ** (Math.floor(Math.log10(country!.population)) - 1),
        ) *
        10 ** (Math.floor(Math.log10(country!.population)) - 1);
      selected = q.options.find(
        (option) => Number(option.label) === rounded,
      )!.id;
      await page
        .getByText(rounded.toLocaleString("de-DE"), { exact: true })
        .click();
    } else {
      if (q.flag) {
        await page.getByAltText("Gesuchte Flagge").click();
        const preview = page.getByRole("dialog", { name: "Gesuchte Flagge" });
        await expect(preview).toBeVisible();
        await preview.getByRole("button", { name: "Bild schließen" }).click();
        await expect(preview).toHaveCount(0);
      }
      if (q.geo) {
        const data = await (
          await request.get(`${api}/geography/${q.geo.id}/${q.geo.version}`, {
            headers,
          })
        ).json();
        selected = data.features.find(
          (f: GeoFeature) =>
            q.prompt ===
            (f.properties.question || `Wo liegt ${f.properties.name}?`),
        )!.id;
        await expect(page.locator('[data-feature-id="de"]')).toHaveCount(0);
      } else if (country) selected = country.code;
      else
        selected = Object.values(featurePools)
          .flat()
          .find(
            (p) =>
              q.prompt === `Wo liegt ${p.name}?` ||
              q.prompt === `Wo fließt ${p.name}?`,
          )!.code;
      const marker = page.locator(`[data-feature-id="${selected}"]`).first();
      await expect(marker).toBeAttached();
      await marker.focus();
      await page.keyboard.press("Enter");
    }
    await expect(page.locator(".feedback")).toContainText("Richtig");
    if (
      ["river", "mountain", "marine", "lake", "city"].includes(q.topic || "")
    ) {
      await expect(
        page.locator(`[data-feature-id="${selected}"]`).first(),
      ).toHaveClass(/is-correct/);
    }
    if (topic === "city") {
      await page.screenshot({
        path: info.outputPath("city-quiz.png"),
        fullPage: true,
      });
      await page.getByRole("button", { name: /Einstellungen/ }).click();
      await page
        .getByRole("combobox", { name: "Farbschema", exact: true })
        .selectOption("dark");
      await page.getByRole("button", { name: /^Quiz/ }).click();
      await page.screenshot({
        path: info.outputPath("city-quiz-dark.png"),
        fullPage: true,
      });
    }
    await page
      .getByRole("button", { name: "Runde beenden", exact: true })
      .click();
  }
  await expect(page.getByLabel("Spielmodus")).toHaveValue("mixed");
});

test("creates, edits, exports, imports and reviews a custom location list", async ({
  page,
  request,
}, info) => {
  const active = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Meine Listen/ }).click();
  await page.getByRole("button", { name: /Neue Liste/ }).click();
  await page.getByLabel("Listenart").selectOption("point_location");
  const title = `Eigene Sehenswürdigkeiten ${info.project.name}`;
  await page.getByLabel("Name der Liste").fill(title);
  const first = page.locator(".item-editor").first();
  await first.getByLabel("Name", { exact: true }).fill("Eiffelturm");
  await first.getByLabel("Breitengrad").fill("48.8584");
  await first.getByLabel("Längengrad").fill("2.2945");
  await first.getByLabel("Kontinent (optional)").selectOption("Europa");
  await page
    .getByRole("button", { name: "+ Ort hinzufügen", exact: true })
    .click();
  const second = page.locator(".item-editor").nth(1);
  await second.getByLabel("Name", { exact: true }).fill("Brandenburger Tor");
  await second.getByLabel("Breitengrad").fill("52.5163");
  await second.getByLabel("Längengrad").fill("13.3777");
  await second.getByLabel("Kontinent (optional)").selectOption("Europa");
  await expect(
    page.getByRole("button", { name: "Eiffelturm", exact: true }),
  ).toBeAttached();
  await page.screenshot({
    path: info.outputPath("location-editor.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Liste speichern", exact: true })
    .click();
  const card = page
    .locator(".collection-card")
    .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
  await card.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await first
    .getByLabel("Beschreibung (optional)")
    .fill("Ein Wahrzeichen von Paris.");
  await page
    .getByRole("button", { name: "Liste speichern", exact: true })
    .click();
  const downloadEvent = page.waitForEvent("download");
  await card.getByRole("button", { name: "Exportieren", exact: true }).click();
  const download = await downloadEvent;
  const file = await download.path();
  const exported = JSON.parse(readFileSync(file!, "utf8"));
  expect(exported.task_type).toBe("geographic");
  expect(exported.items[0].geometry.coordinates[1]).toBe(48.8584);
  await card.getByRole("button", { name: "Lernen", exact: true }).click();
  await page.getByRole("button", { name: "Zum Quiz", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Region", exact: true })
    .selectOption("Europa");
  const started = page.waitForResponse(
    (response) =>
      response.url().endsWith("/sessions") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Quiz starten", exact: true }).click();
  const session = (await (await started).json()) as Session;
  const q = session.questions[0];
  const dataset = await (
    await request.get(`${api}/geography/${q.geo!.id}/${q.geo!.version}`, {
      headers,
    })
  ).json();
  const wrong = dataset.features.find(
    (f: GeoFeature) => q.prompt !== `Wo liegt ${f.properties.name}?`,
  )!;
  const marker = page.locator(`[data-feature-id="${wrong.id}"]`);
  await expect(marker).toBeAttached();
  await marker.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".feedback")).toContainText("Richtige Antwort:");
  await page.reload();
  await expect(page.locator(".feedback")).toContainText("Richtige Antwort:");
  await expect(page.locator(`[data-feature-id="${wrong.id}"]`)).toHaveClass(
    /is-wrong/,
  );
  await page
    .getByRole("button", { name: "Runde beenden", exact: true })
    .click();
  const review = (await (
    await request.post(`${api}/sessions`, { headers, data: { mode: "review" } })
  ).json()) as Session;
  const reviewed = review.questions.find(
    (p) => p.prompt === q.prompt && p.task_type === "geographic",
  );
  expect(reviewed?.geo).toEqual(q.geo);
  const collections = await (
    await request.get(`${api}/collections`, { headers })
  ).json();
  const collection = collections.find(
    (c: { title: string }) => c.title === title,
  );
  const snapshot = exported.items as GeoFeature[];
  await request.delete(`${api}/collections/${collection.id}`, { headers });
  const imported = await request.post(`${api}/collections/import`, {
    headers,
    data: exported,
  });
  expect(imported.ok()).toBe(true);
  const importedCollection = await imported.json();
  expect(importedCollection.items).toEqual(snapshot);
  await request.delete(`${api}/collections/${importedCollection.id}`, {
    headers,
  });
});
