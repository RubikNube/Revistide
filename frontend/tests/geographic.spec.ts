import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { GeoDocument, Session } from "../src/types";
const api = "http://127.0.0.1:3101/api/v1",
  headers = { Authorization: "Bearer e2e-token" };
const features = [
  {
    type: "Feature",
    id: "tower",
    geometry: { type: "Point", coordinates: [2.2945, 48.8584] },
    properties: { display_name: "Mein Turm", height: 300 },
  },
  {
    type: "Feature",
    id: "route",
    geometry: {
      type: "MultiLineString",
      coordinates: [
        [
          [30, -20],
          [31, -21],
        ],
        [
          [32, -22],
          [33, -23],
        ],
      ],
    },
    properties: { display_name: "Meine Route" },
  },
  {
    type: "Feature",
    id: "park",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [
          [2, 2],
          [2, 4],
          [4, 4],
          [4, 2],
          [2, 2],
        ],
      ],
    },
    properties: { display_name: "Mein Park" },
  },
];
test("imports mapped GeoJSON, edits shared metadata, explores polygon holes and quizzes from the same shapes", async ({
  page,
  request,
}, info) => {
  const active = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });
  const title = `Eigene Geografie ${info.project.name}`;
  let id = "";
  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.goto("/");
    await page
      .getByRole("button", { name: "Meine Listen", exact: true })
      .click();
    await page
      .getByRole("button", { name: "JSON importieren", exact: true })
      .click();
    await page
      .getByRole("textbox", { name: "JSON-Inhalt", exact: true })
      .fill(JSON.stringify({ type: "FeatureCollection", features }));
    await page
      .getByRole("button", { name: "Liste importieren", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "GeoJSON-Import prüfen", exact: true }),
    ).toBeVisible();
    await page.getByLabel("Name der Liste", { exact: true }).fill(title);
    await page
      .getByRole("combobox", { name: "Namensfeld", exact: true })
      .selectOption("display_name");
    await page
      .getByRole("button", { name: "Zur Kartenvorschau", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Kartenvorschau", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("checkbox", {
        name: "Im gemischten Quiz für „Welt“ verwenden",
        exact: true,
      })
      .check();
    await page
      .getByRole("button", { name: "Liste speichern", exact: true })
      .click();
    const card = page
      .locator(".collection-card")
      .filter({ has: page.getByRole("heading", { name: title, exact: true }) });
    await expect(card).toBeVisible();
    const list = await (
      await request.get(`${api}/collections`, { headers })
    ).json();
    id = list.find((c: { title: string }) => c.title === title).id;
    await card.getByRole("button", { name: "Bearbeiten", exact: true }).click();
    const first = page.locator(".item-editor").first();
    await first
      .getByLabel("Beschreibung (optional)", { exact: true })
      .fill("Meine Beschreibung");
    await page
      .getByRole("button", { name: "Liste speichern", exact: true })
      .click();
    const pendingDownload = page.waitForEvent("download");
    await card
      .getByRole("button", { name: "Exportieren", exact: true })
      .click();
    const file = await (await pendingDownload).path();
    const doc = JSON.parse(readFileSync(file!, "utf8")) as GeoDocument;
    expect(doc.schema_version).toBe(2);
    expect(doc.geography.include_in_mixed).toBe(true);
    expect(doc.items[2].geometry).toEqual(features[2].geometry);
    await page
      .getByRole("button", { name: "Lernen", exact: true })
      .first()
      .click();
    await page
      .getByRole("combobox", { name: "Thema", exact: true })
      .selectOption("countries");
    await page.getByRole("checkbox", { name: new RegExp(`^${title}`) }).check();
    await page.getByRole("checkbox", { name: /^Länder/ }).uncheck();
    await expect(
      page.locator(
        `[data-layer-id="collection:${id}"] [data-feature-id="park"]`,
      ),
    ).toBeAttached();
    async function clickMap(lon: number, lat: number) {
      await page.locator(".mapHost svg").scrollIntoViewIfNeeded();
      const point = await page.locator(".mapHost svg").evaluate(
        (svg, args) => {
          const [lon, lat] = args;
          const t = Math.asin(
              (Math.sqrt(3) / 2) * Math.sin((lat * Math.PI) / 180),
            ),
            t2 = t * t,
            t6 = t ** 6;
          const x =
            600 +
            (((215 * 2 * Math.sqrt(3) * lon * Math.PI) / 180) * Math.cos(t)) /
              (3 *
                (1.340264 +
                  3 * -0.081106 * t2 +
                  t6 * (7 * 0.000893 + 9 * 0.003796 * t2)));
          const y =
            292 -
            215 *
              t *
              (1.340264 - 0.081106 * t2 + t6 * (0.000893 + 0.003796 * t2));
          const point = new DOMPoint(x, y).matrixTransform(
            (svg as SVGSVGElement).getScreenCTM()!,
          );
          return { x: point.x, y: point.y };
        },
        [lon, lat],
      );
      await page.mouse.click(point.x, point.y);
    }
    await clickMap(3, 3);
    await expect(page.locator(".country-info h3")).toHaveText(
      "Was möchtest du entdecken?",
    );
    await clickMap(1, 1);
    await expect(page.locator(".country-info h3")).toHaveText("Mein Park");
    await page.screenshot({
      path: info.outputPath("geographic-layers.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Quiz", exact: true }).click();
    await page
      .getByRole("combobox", { name: "Thema", exact: true })
      .selectOption(id);
    const started = page.waitForResponse(
      (r) => r.url().endsWith("/sessions") && r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Quiz starten", exact: true })
      .click();
    const session = (await (await started).json()) as Session;
    const q = session.questions[0];
    const target = doc.items.find(
      (f) =>
        q.prompt ===
        (f.properties.question || `Wo liegt ${f.properties.name}?`),
    )!;
    const marker = page.locator(`[data-feature-id="${target.id}"]`).first();
    await expect(marker).toBeAttached();
    await marker.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".feedback")).toContainText("Richtig");
    await expect(marker).toHaveClass(/is-correct/);
    await page
      .getByRole("button", { name: "Runde beenden", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Meine Listen", exact: true })
      .click();
    await card
      .getByRole("button", { name: "Archivieren", exact: true })
      .click();
    await card
      .getByRole("button", { name: "Jetzt archivieren", exact: true })
      .click();
    await expect(card).toHaveCount(0);
    await page
      .getByRole("button", {
        name: "Archivierte geografische Listen anzeigen",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: `Aktivieren: ${title}`, exact: true })
      .click();
    await expect(card).toBeVisible();
  } finally {
    if (id) await request.delete(`${api}/collections/${id}`, { headers });
  }
});
test("edits a bundled list directly and previews restoration of its original", async ({
  page,
  request,
}) => {
  const active = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });
  try {
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.goto("/");
    await page
      .getByRole("button", { name: "Meine Listen", exact: true })
      .click();
    const card = page.locator(".collection-card").filter({
      has: page.getByRole("heading", { name: "Berge", exact: true }),
    });
    await card.getByRole("button", { name: "Bearbeiten", exact: true }).click();
    await page
      .locator(".item-editor")
      .first()
      .getByLabel("Name", { exact: true })
      .fill("Mein Kilimandscharo");
    await page
      .getByRole("button", { name: "Liste speichern", exact: true })
      .click();
    const edited = await (
      await request.get(`${api}/collections/geo-mountain`, { headers })
    ).json();
    expect(edited.items[0].properties.name).toBe("Mein Kilimandscharo");
    await card
      .getByRole("button", { name: "Original wiederherstellen", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", {
        name: "Original wiederherstellen",
        exact: true,
      }),
    ).toContainText("1 Einträge ändern");
    await page
      .getByRole("button", { name: "Jetzt wiederherstellen", exact: true })
      .click();
    await expect(
      page.getByRole("dialog", {
        name: "Original wiederherstellen",
        exact: true,
      }),
    ).toHaveCount(0);
    const restored = await (
      await request.get(`${api}/collections/geo-mountain`, { headers })
    ).json();
    expect(restored.items[0].properties.name).toBe("Kilimandscharo");
  } finally {
    await request.post(`${api}/collections/geo-mountain/restore`, { headers });
  }
});
