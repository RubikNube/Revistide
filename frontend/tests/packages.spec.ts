import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Collection, Session } from "../src/types";
const headers = { Authorization: "Bearer e2e-token" };
const api = "http://127.0.0.1:3101/api/v1";

test("regional feedback names both answers and highlights the correct point", async ({
  page,
  request,
}) => {
  const collection = await request.get(`${api}/collections/pack-mv`, {
    headers,
  });
  expect(collection.ok()).toBeTruthy();
  const { package: pack } = (await collection.json()) as Collection;
  const lake = "nature-naturschutzgebiet-galenbecker-see";
  const park = "nature-naturpark-flusslandschaft-peenetal";
  const session: Session = {
    id: "rostock-feedback",
    mode: "quiz",
    region: "Welt",
    collection_id: "pack-mv",
    cursor: 0,
    completed: false,
    questions: [
      {
        id: "rostock",
        task_type: "package",
        prompt: "Wo liegt Rostock?",
        package: {
          ...pack!,
          layer: "map",
          format: "map",
          highlight: false,
        },
        options: [],
        response: null,
      },
      ...[
        "Naturschutzgebiet Galenbecker See",
        "Naturpark Flusslandschaft Peenetal",
      ].map((name) => ({
        id: name,
        task_type: "package" as const,
        prompt: `Wo liegt ${name}?`,
        package: {
          ...pack!,
          layer: "nature",
          format: "map" as const,
          highlight: false,
        },
        options: [],
        response: null,
      })),
    ],
  };
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.route("**/api/v1/sessions/active", (route) =>
    route.fulfill({ json: session }),
  );
  await page.route(`**/api/v1/sessions/${session.id}/answers`, (route) => {
    const { selected } = route.request().postDataJSON();
    const question = session.questions[session.cursor];
    const expected = ["map-rostock", lake, park][session.cursor];
    question.package!.target = expected;
    question.response = {
      selected,
      expected,
      correct: selected === expected,
      answer_label: session.cursor === 0 ? "Rostock" : question.id,
    };
    return route.fulfill({ json: session });
  });

  await page.route(`**/api/v1/sessions/${session.id}/next`, (route) => {
    session.cursor++;
    return route.fulfill({ json: session });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Landkreis Vorpommern-Rügen" })
    .press("Enter");
  const feedback = page.locator(".quiz-header > .feedback");
  const expected =
    "Deine Antwort: Landkreis Vorpommern-Rügen. Richtige Antwort: Rostock.";
  await expect(feedback).toHaveText(expected);
  await page.reload();
  await expect(feedback).toHaveText(expected);

  const next = page.getByRole("button", { name: "Weiter", exact: true });
  const point = (id: string) => page.locator(`[data-feature-id="${id}"]`);
  const ring = page.locator('circle[stroke="#00b85c"]');
  await next.click();
  await expect(point(lake).locator("circle").first()).toHaveAttribute("r", "6");
  await expect(ring).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "dark" });
  await point(park).press("Enter");
  await expect(point(lake).locator('circle[r="10"]')).toHaveCSS(
    "stroke",
    "rgb(255, 255, 255)",
  );
  await expect(point(park).locator("circle").first()).toHaveCSS(
    "fill",
    "rgb(211, 60, 65)",
  );
  await expect(point(lake).locator(ring)).toBeVisible();
  await page.getByRole("button", { name: "Vergrößern", exact: true }).click();
  await expect(ring).toBeVisible();
  await next.click();
  await expect(ring).toHaveCount(0);
  await page.emulateMedia({ colorScheme: "light" });
  await point(park).press("Enter");
  await expect(point(park).locator(ring)).toBeVisible();
});

test("imports and exports a regional package and checks each quiz mode", async ({
  page,
  request,
}) => {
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
  const source = page.getByRole("combobox", { name: "Thema", exact: true });

  // Select Hawaii with the keyboard. Check that the map shows its name and image.
  await button("Lernen").click();
  await source.selectOption("pack-usa");
  await expect(page.locator(".pack-target")).toHaveCount(50);
  await page.locator('[data-feature-id="state-HI"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Hawaii" })).toBeVisible();
  await expect(page.locator(".pack-image")).toBeVisible();

  const info = page.locator(".country-info");
  const map = page.locator(".map-shell");
  const checkLayout = async () => {
    const card = (await info.boundingBox())!;
    const bounds = (await map.boundingBox())!;
    if (page.viewportSize()!.width > 1100) {
      expect(card.x + card.width).toBeLessThan(bounds.x);
      expect(card.y).toBeCloseTo(bounds.y, 0);
    } else {
      expect(card.y).toBeGreaterThan(bounds.y + bounds.height);
    }
  };
  await checkLayout();
  await expect(page.locator('[data-feature-id="state-HI"]')).toHaveCSS(
    "outline-style",
    "none",
  );
  await button("Informationen schließen").click();
  await expect(info).not.toContainText("Hawaii");

  // Each new layer adds targets to the seven districts on the Bayern map.
  await source.selectOption("pack-bayern");
  await expect(page.locator(".pack-target")).toHaveCount(7);
  const district = page.locator('[data-feature-id="map-oberfranken"]');
  await district.focus();
  await page.keyboard.press("Enter");
  await expect(info).toContainText("Bayreuth");
  await expect(district).toHaveCSS("outline-style", "none");
  await expect(district.locator("path")).toHaveCSS("stroke-width", "2px");
  await checkLayout();
  await page.getByLabel("Flüsse", { exact: true }).check();
  await expect(page.locator(".pack-target")).toHaveCount(39);
  await page.getByLabel("Sehenswürdigkeiten", { exact: true }).check();
  await expect(page.locator(".pack-target")).toHaveCount(59);

  await source.selectOption({ label: "Mecklenburg-Vorpommern" });
  await expect(page.locator(".pack-target")).toHaveCount(8);
  await expect(map).toContainText("©GeoBasis-DE/MV");
  await button("Vergrößern").click();
  await expect(button("Zurücksetzen")).toBeEnabled();
  await button("Zurücksetzen").click();
  await button("Landkreis Rostock").press("Enter");
  await expect(info).toContainText("Güstrow");
  await checkLayout();
  await page.getByLabel("Inseln", { exact: true }).check();
  await expect(page.locator(".pack-target")).toHaveCount(18);
  await button("Greifswalder Oie").press("Enter");
  await expect(info).toContainText("Leuchtturm");
  await info
    .getByRole("button", { name: "Greifswalder Oie vergrößern" })
    .click();
  await expect(page.locator(".image-dialog img")).toBeVisible();
  await button("Bild schließen").click();
  await page.getByLabel("Städte", { exact: true }).check();
  await page.locator('[data-feature-id="city-rostock"]').press("Enter");
  await expect(info.getByRole("heading", { name: "Rostock" })).toBeVisible();
  await info.locator(".pack-image").click();
  await expect(page.locator(".image-dialog img")).toBeVisible();
  await button("Bild schließen").click();
  await button("Informationen schließen").click();

  await source.selectOption({ label: "Färöer-Inseln" });
  await expect(page.locator(".pack-target")).toHaveCount(18);
  const smallIsland = button("Lítla Dímun");
  await smallIsland.locator("path").click();
  await expect(
    info.getByRole("heading", { name: "Lítla Dímun" }),
  ).toBeVisible();
  await button("Informationen schließen").click();
  await smallIsland.focus();
  await page.keyboard.press("Enter");
  await expect(
    info.getByRole("heading", { name: "Lítla Dímun" }),
  ).toBeVisible();
  await page.getByLabel("Orte", { exact: true }).check();
  await expect(page.locator(".pack-target")).toHaveCount(31);
  await page.getByLabel("Sehenswürdigkeiten", { exact: true }).check();
  await expect(page.locator(".pack-target")).toHaveCount(40);
  await button("Kap Enniberg").click();
  await expect(
    info.getByRole("heading", { name: "Kap Enniberg" }),
  ).toBeVisible();
  await expect(info).toContainText("754 Meter");
  const thumbnail = info.locator(".pack-image");
  const preview = page.locator(".image-dialog");
  await thumbnail.click();
  await expect(preview).toBeVisible();
  await expect(preview.locator("img")).toHaveAttribute(
    "src",
    (await thumbnail.getAttribute("src"))!,
  );
  expect((await preview.locator("img").boundingBox())!.width).toBeGreaterThan(
    (await thumbnail.boundingBox())!.width,
  );
  await expect(preview).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(button("Kap Enniberg vergrößern")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(preview).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(preview).toHaveCount(0);
  await expect(
    info.getByRole("heading", { name: "Kap Enniberg" }),
  ).toBeVisible();

  // Answer a question from the imported package. The exported ZIP must match the original byte for byte.
  await button("Meine Listen").click();
  await page.getByText("Geografiepakete verwalten").click();
  await page
    .getByLabel("Geografiepaket (ZIP)")
    .setInputFiles("../examples/inseln.zip");
  await button("Paket importieren").click();
  await expect(page.getByText("Paket importiert.")).toBeVisible();
  await button("Quiz").click();
  await source.selectOption({ label: "Färöer-Inseln" });
  const mode = page.getByRole("combobox", { name: "Spielmodus" });
  await expect(mode).toHaveValue("island");
  await expect(mode.locator("option")).toHaveText([
    "Inseln",
    "Orte",
    "Sehenswürdigkeiten",
    "Bilderquiz",
    "Färöer-Mix",
  ]);
  await source.selectOption({ label: "Zwei Inseln" });
  const id = await source.inputValue();
  await button("Quiz starten").click();
  await page.locator(".pack-target").first().click();
  await expect(page.locator(".quiz-task h3")).toBeVisible();
  const pack = await (
    await request.get(api + "/collections/" + id, { headers })
  ).json();
  const archive = await request.get(
    api + "/packages/" + id + "/" + pack.package.version + "/export",
    { headers },
  );
  expect(
    (await archive.body()).equals(readFileSync("../examples/inseln.zip")),
  ).toBeTruthy();
  const mixed: Session = await (
    await request.post(api + "/sessions", {
      headers,
      data: { mode: "quiz", all_collections: true },
    })
  ).json();
  expect(mixed.questions.some((q) => q.collection_id === id)).toBe(true);
  await request.delete(api + "/packages/" + id, { headers });
  expect(
    await (await request.get(api + "/sessions/active", { headers })).json(),
  ).toBeNull();

  // Submit one answer in each built-in package mode.
  for (const [region, modes] of Object.entries({
    usa: [
      "state",
      "river",
      "mountain",
      "landmark",
      "natural",
      "famous",
      "capital",
      "flag",
    ],
    bayern: [
      "map",
      "city",
      "river",
      "lake",
      "mountain",
      "sight",
      "nature",
      "seat",
      "mix",
      "photo",
    ],
    mv: [
      "map",
      "city",
      "island",
      "lake",
      "river",
      "nature",
      "sight",
      "seat",
      "photo",
      "mix",
    ],
    faroe: ["island", "place", "sight", "photo", "mix"],
  })) {
    for (const topic of modes) {
      const session: Session = await (
        await request.post(api + "/sessions", {
          headers,
          data: { mode: "quiz", collection_id: "pack-" + region, topic },
        })
      ).json();
      expect(session.questions).toHaveLength(
        topic === "seat" || topic === "map"
          ? region === "mv"
            ? 8
            : 7
          : region === "faroe" && ["sight", "photo"].includes(topic)
            ? 9
            : 10,
      );
      if (topic === "mix")
        expect(
          new Set(session.questions.map((q) => q.package?.layer)).size,
        ).toBe(region === "faroe" ? 3 : 7);
      const q = session.questions[0];
      if (["flag", "photo"].includes(topic)) {
        // If the photo fails to load, the choices must stay disabled until the retry succeeds.
        if (topic === "photo")
          await page.route("**/media/*", (route) => route.abort());
        await page.reload();
        await expect(page.locator(".choice")).toHaveCount(4);
        if (topic === "photo") {
          await expect(page.locator(".choice").first()).toBeDisabled();
          await page.unroute("**/media/*");
          await button("Bild erneut laden").click({ timeout: 5000 });
        }
        await expect(page.locator(".choice").first()).toBeEnabled();
        await page.locator(".pack-image").first().click();
        await expect(preview).toBeVisible();
        await button("Bild schließen").click();
        await expect(preview).toHaveCount(0);
        await expect(page.locator(".choice").first()).toBeEnabled();
        if (topic === "photo")
          await expect(page.locator(".mapHost")).toHaveCount(0);
        if (region === "faroe" || region === "mv") {
          expect(
            new Set(await page.locator(".choice").allTextContents()).size,
          ).toBe(4);
          expect(q.package?.image).toMatch(/^sight-.+\.jpg$/);
        }
      }
      const doc = await (
        await request.get(
          api + "/packages/" + q.package!.id + "/" + q.package!.version,
          { headers },
        )
      ).json();
      // Avoid leaving package corrections in the shared review queue.
      const { layer, format, target, image } = q.package!;
      const items: {
        id: string;
        name: string;
        image?: string;
        answer?: string;
      }[] = doc.layers.find((l: { id: string }) => l.id === layer).items;
      const template = doc.modes.find(
        (m: { layer: string; format: string }) =>
          m.layer === layer && m.format === format,
      ).prompt;
      const item = items.find((item) =>
        format === "photo"
          ? item.image === image
          : target
            ? item.id === target
            : q.prompt === template.replace("{name}", item.name),
      )!;
      const label =
        format === "flags"
          ? item.image
          : format === "text"
            ? item.answer
            : item.name;
      const selected = q.options.length
        ? q.options.find((o) => o.label === label)!.id
        : item.id;
      const endpoint = `/sessions/${session.id}/answers`;
      let answer;
      if (format === "flags") {
        const number = q.options.findIndex((o) => o.id === selected) + 1;
        const response = page.waitForResponse("**" + endpoint);
        await button(`Flagge ${number}`).click();
        answer = await response;
      } else {
        answer = await request.post(api + endpoint, {
          headers,
          data: { question_id: q.id, selected },
        });
      }
      expect(answer.ok()).toBeTruthy();
      expect((await answer.json()).questions[0].response.correct).toBe(true);
      await request.delete(api + "/sessions/" + session.id, { headers });
    }
  }
});
