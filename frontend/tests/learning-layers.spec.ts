import { expect, test } from "@playwright/test";
const api = "http://127.0.0.1:3101/api/v1";
const headers = { Authorization: "Bearer e2e-token" };

test("explores built-in and custom layers together without recording answers or resetting zoom", async ({
  page,
  request,
}, info) => {
  const active = await (
    await request.get(`${api}/sessions/active`, { headers })
  ).json();
  if (active) await request.delete(`${api}/sessions/${active.id}`, { headers });
  const ids: string[] = [];
  try {
    for (const suffix of ["A", "B"]) {
      const response = await request.post(`${api}/collections`, {
        headers,
        data: {
          schema_version: 1,
          task_type: "point_location",
          title: `Eigene Sehenswürdigkeiten ${suffix}`,
          items: [
            {
              id: "de",
              name: `Eigener Turm ${suffix}`,
              latitude: 48.8584,
              longitude: 2.2945,
              description: `Beschreibung ${suffix}`,
              wikipedia_url: "https://de.wikipedia.org/wiki/Eiffelturm",
            },
          ],
        },
      });
      expect(response.ok()).toBe(true);
      ids.push((await response.json()).id);
    }
    const before = await (
      await request.get(`${api}/progress`, { headers })
    ).json();
    const mapRequests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/maps/")) mapRequests.push(request.url());
    });
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Kartenebenen", exact: true }),
    ).toBeVisible();
    const countries = page.getByRole("checkbox", { name: /^Länder/ });
    await expect(countries).toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: /^Flüsse/ }),
    ).not.toBeChecked();
    await expect(page.locator(".mapHost svg")).toBeVisible();
    expect(
      mapRequests.some((url) => url.includes("/geography/geo-river/")),
    ).toBe(false);
    await page.getByRole("button", { name: "Vergrößern", exact: true }).click();
    const view = await page.locator(".mapHost svg").getAttribute("viewBox");
    await page.getByRole("checkbox", { name: /^Flüsse/ }).check();
    const nil = page.locator(
      '[data-layer-id="world:river"] [data-feature-id="river-nil"]',
    );
    await expect(nil).toBeVisible();
    await expect(page.locator(".mapHost svg")).toHaveAttribute(
      "viewBox",
      view!,
    );
    await nil.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".country-info h3")).toHaveText("Nil");
    await expect(page.locator(".country-info")).toContainText("6.650 km");
    await page.getByRole("checkbox", { name: /^Berge/ }).check();
    const mountain = page.locator(
      '[data-layer-id="world:mountain"] [data-feature-id="mountain-kilimandscharo"]',
    );
    await expect(mountain).toBeAttached();
    await mountain.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".country-info")).toContainText("5.895 m");
    await page.getByRole("checkbox", { name: /^Seen/ }).check();
    const lake = page.locator(
      '[data-layer-id="world:lake"] [data-feature-id="lake-victoria"]',
    );
    await expect(lake).toBeAttached();
    await lake.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".country-info h3")).toHaveText("Viktoriasee");
    await page.getByRole("checkbox", { name: /^Ozeane & Meere/ }).check();
    const sea = page.locator(
      '[data-layer-id="world:marine"] [data-feature-id="marine-mediterranean"]',
    );
    await expect(sea).toBeAttached();
    await sea.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".country-info h3")).toHaveText("Mittelmeer");
    expect(
      await page
        .locator(".mapHost svg")
        .evaluate((svg) =>
          svg.firstElementChild?.getAttribute("data-layer-id"),
        ),
    ).toBe("world:marine");
    await page.getByRole("checkbox", { name: /^Städte/ }).check();
    const city = page.locator(
      '[data-layer-id="world:city"] [data-feature-id="city-cairo"]',
    );
    await expect(city).toBeAttached();
    await city.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".country-info h3")).toHaveText("Kairo");
    await expect(page.locator(".country-info")).toContainText("31.248022");
    for (const [index, suffix] of ["A", "B"].entries()) {
      await page
        .getByRole("checkbox", {
          name: new RegExp(`^Eigene Sehenswürdigkeiten ${suffix}`),
        })
        .check();
      const point = page.locator(
        `[data-layer-id="collection:${ids[index]}"] [data-feature-id="de"]`,
      );
      await expect(point).toBeAttached();
      await point.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator(".country-info h3")).toHaveText(
        `Eigener Turm ${suffix}`,
      );
      await expect(point).toHaveClass(/is-selected/);
    }
    await page
      .getByRole("checkbox", { name: /^Eigene Sehenswürdigkeiten B/ })
      .uncheck();
    await expect(page.locator(".country-info h3")).toHaveText(
      "Welches Land interessiert dich?",
    );
    await expect(
      page.locator(`[data-layer-id="collection:${ids[1]}"]`),
    ).toHaveAttribute("hidden");
    await countries.uncheck();
    const germany = page.locator('.country[data-country="de"]').first();
    await expect(germany).not.toHaveAttribute("role", "button");
    await germany.dispatchEvent("click");
    await expect(page.locator(".country-info h3")).toHaveText(
      "Was möchtest du entdecken?",
    );
    await expect(page.locator(".mapHost svg")).toHaveAttribute(
      "viewBox",
      view!,
    );
    await page.screenshot({
      path: info.outputPath("learning-layers.png"),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: /Einstellungen/ }).click();
    await page
      .getByRole("combobox", { name: "Farbschema", exact: true })
      .selectOption("dark");
    await page.getByRole("button", { name: "Lernen", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: /^Flüsse/ })).toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: /^Länder/ }),
    ).not.toBeChecked();
    await expect(page.locator('[data-layer-id="world:river"]')).toBeVisible();
    await page.screenshot({
      path: info.outputPath("learning-layers-dark.png"),
      fullPage: true,
    });
    await request.delete(`${api}/collections/${ids[0]}`, { headers });
    await page.getByRole("button", { name: "Quiz", exact: true }).click();
    await page.getByRole("button", { name: "Lernen", exact: true }).click();
    await expect(
      page.getByRole("checkbox", { name: /^Eigene Sehenswürdigkeiten A/ }),
    ).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("checkbox", { name: /^Länder/ })).toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: /^Flüsse/ }),
    ).not.toBeChecked();
    const after = await (
      await request.get(`${api}/progress`, { headers })
    ).json();
    expect(after.attempts).toBe(before.attempts);
    expect(after.mistakes).toBe(before.mistakes);
  } finally {
    for (const id of ids)
      await request.delete(`${api}/collections/${id}`, { headers });
  }
});

test("retries a failed map layer while other enabled layers stay usable", async ({
  page,
  request,
}) => {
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
  await page.route("**/geography/geo-river/*", (route) => route.abort(), {
    times: 1,
  });
  await page.goto("/");
  await page.getByRole("checkbox", { name: /^Flüsse/ }).check();
  await expect(page.getByRole("alert")).toContainText("Flüsse");
  await page.getByRole("checkbox", { name: /^Berge/ }).check();
  const mountain = page.locator(
    '[data-layer-id="world:mountain"] [data-feature-id="mountain-kilimandscharo"]',
  );
  await expect(mountain).toBeAttached();
  await mountain.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".country-info h3")).toHaveText("Kilimandscharo");
  await page
    .getByRole("button", { name: "Erneut laden: Flüsse", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.locator('[data-layer-id="world:river"] [data-feature-id="river-nil"]'),
  ).toBeAttached();
  await expect(page.locator(".country-info h3")).toHaveText("Kilimandscharo");
});

test("selects a smaller sea inside its parent sea by pointer", async ({
  page,
  request,
}) => {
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
  await page
    .getByRole("combobox", { name: "Region", exact: true })
    .selectOption("Europa");
  await page.getByRole("checkbox", { name: /^Ozeane & Meere/ }).check();
  await page.getByRole("checkbox", { name: /^Länder/ }).uncheck();
  await expect(
    page.locator(
      '[data-layer-id="world:marine"] [data-feature-id="marine-adriatic-sea"]',
    ),
  ).toBeAttached();
  await page.locator(".mapHost").scrollIntoViewIfNeeded();
  const { projectPoint } = await import("../src/components/point-geometry");
  const [x, y] = projectPoint(15, 43);
  const point = await page.locator(".mapHost svg").evaluate(
    (svg, [x, y]) => {
      const p = new DOMPoint(x, y).matrixTransform(
        (svg as SVGSVGElement).getScreenCTM()!,
      );
      return { x: p.x, y: p.y };
    },
    [x, y],
  );
  const hit = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return {
      tag: el?.tagName,
      feature: el
        ?.closest("[data-feature-id]")
        ?.getAttribute("data-feature-id"),
      x,
      y,
    };
  }, point);
  expect(hit.feature, JSON.stringify(hit)).toBe("marine-adriatic-sea");
  await page.mouse.click(point.x, point.y);
  await expect(page.locator(".country-info h3")).toHaveText(
    "Adriatisches Meer",
  );
});
