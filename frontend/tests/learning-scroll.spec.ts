import { expect, test, type Locator, type Page } from "@playwright/test";
import { defaultGeography } from "../src/components/geographic-geometry";

const api = "http://127.0.0.1:3101/api/v1";
const headers = { Authorization: "Bearer e2e-token" };

async function revealed(info: Locator) {
  await expect
    .poll(() =>
      info.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const top = (visualViewport?.offsetTop ?? 0) + 12;
        const bottom =
          (visualViewport?.offsetTop ?? 0) +
          (visualViewport?.height ?? innerHeight) -
          12;
        return rect.height > bottom - top
          ? Math.abs(rect.top - top)
          : Math.max(0, top - rect.top, rect.bottom - bottom);
      }),
    )
    .toBeLessThan(3);
}

async function prepare(page: Page) {
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  await page.goto("/");
  await expect(page.locator(".mapHost svg")).toBeVisible();
}

test("learning reveals country and layer details on every map activation", async ({
  page,
}) => {
  await prepare(page);
  const country = page.locator('[data-country="de"]').first();
  const info = page.locator(".country-info");
  await country.dispatchEvent("click");
  await expect(info.locator("h3")).toHaveText("Deutschland");
  await revealed(info);

  // Re-selecting the same object must still reveal the card.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await country.dispatchEvent("click");
  await revealed(info);
  const before = await page.evaluate(() => scrollY);
  await country.dispatchEvent("click");
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => scrollY)).toBe(before);

  await page.getByRole("checkbox", { name: /^Flüsse/ }).check();
  const river = page.locator(
    '[data-layer-id="world:river"] [data-feature-id="river-nil"]',
  );
  await river.focus();
  await page.keyboard.press("Enter");
  await expect(info.locator("h3")).toHaveText("Nil");
  await revealed(info);

  // Zooming is independent of revealing information.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page
    .getByRole("button", { name: "Vergrößern", exact: true })
    .dispatchEvent("click");
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

for (const kind of ["point_location", "geographic"] as const) {
  test(`${kind} learning reveals short and tall details with reduced motion`, async ({
    page,
    request,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ ...page.viewportSize()!, height: 400 });
    const items = ["short", "tall"].map((id, index) => {
      const description =
        id === "short"
          ? "Kurze Beschreibung"
          : "Lange Beschreibung. ".repeat(100);
      return kind === "point_location"
        ? { id, name: id, latitude: 48, longitude: 2 + index * 30, description }
        : {
            type: "Feature",
            id,
            geometry: { type: "Point", coordinates: [2 + index * 30, 48] },
            properties: { name: id, description },
          };
    });
    const response = await request.post(`${api}/collections`, {
      headers,
      data: {
        schema_version: kind === "geographic" ? 2 : 1,
        task_type: kind,
        title: `Scroll ${kind}`,
        ...(kind === "geographic" ? { geography: defaultGeography() } : {}),
        items,
      },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const { id } = await response.json();
    try {
      await prepare(page);
      await page
        .getByRole("combobox", { name: "Thema", exact: true })
        .selectOption(id);
      const info = page.locator(".point-learning > .panel");
      const short = page.locator('[data-feature-id="short"]').first();
      await short.click();
      await revealed(info);
      await expect(info).toBeInViewport({ ratio: 1 });
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
      await short.dispatchEvent("click");
      await revealed(info);
      const tall = page.locator('[data-feature-id="tall"]').first();
      await tall.focus();
      await page.keyboard.press("Enter");
      await expect(info.locator("h3")).toHaveText("tall");
      await revealed(info);
      expect(
        await info.evaluate(
          (element) => element.getBoundingClientRect().height,
        ),
      ).toBeGreaterThan(await page.evaluate(() => innerHeight));
    } finally {
      await request.delete(`${api}/collections/${id}`, { headers });
    }
  });
}
