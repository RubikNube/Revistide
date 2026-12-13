import { expect, test } from "@playwright/test";

test("imports map questions, answers by keyboard, resumes and reuses cached SVGs", async ({
  page,
  request,
}) => {
  const headers = { Authorization: "Bearer e2e-token" };
  const active = await (
    await request.get("http://127.0.0.1:3101/api/v1/sessions/active", {
      headers,
    })
  ).json();
  if (active)
    await request.delete(`http://127.0.0.1:3101/api/v1/sessions/${active.id}`, {
      headers,
    });
  await page.addInitScript(() =>
    localStorage.setItem(
      "revistide.connection",
      JSON.stringify({ origin: "", token: "e2e-token" }),
    ),
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const svgRequests = new Set<string>();
  const cachedRequests = new Set<string>();
  cdp.on("Network.requestWillBeSent", ({ requestId, request: asset }) => {
    if (asset.url.includes("/api/v1/maps/") && asset.url.endsWith("/svg"))
      svgRequests.add(requestId);
  });
  cdp.on("Network.requestServedFromCache", ({ requestId }) =>
    cachedRequests.add(requestId),
  );
  cdp.on("Network.responseReceived", ({ requestId, response }) => {
    if (response.fromDiskCache) cachedRequests.add(requestId);
  });
  await page.goto("/");
  await expect(page.locator(".mapHost svg")).toBeVisible();
  await page.getByRole("button", { name: /Meine Listen/ }).click();
  const input = JSON.stringify({
    schema_version: 1,
    task_type: "map",
    title: "Kartenimport",
    items: [
      {
        id: "de",
        question: "Finde Deutschland",
        map_id: "world",
        answer_feature_id: "de",
        viewport_id: "Europa",
      },
    ],
  });
  await page.getByRole("button", { name: "JSON importieren" }).click();
  await page.getByRole("textbox", { name: /JSON/ }).fill(input);
  await page
    .getByRole("button", { name: "Liste importieren", exact: true })
    .click();
  const card = page
    .locator(".collection-card")
    .filter({ hasText: "Kartenimport" })
    .last();
  await expect(card).toBeVisible();
  await expect(card.getByRole("button", { name: "Bearbeiten" })).toHaveCount(0);
  await card.getByRole("button", { name: "Lernen", exact: true }).click();
  await expect(page.locator(".learn-item")).toContainText("Deutschland");
  await page.getByRole("button", { name: "Auf Karte anzeigen" }).click();
  await expect(page.locator('[data-feature-id="de"]').first()).toHaveClass(
    /is-selected/,
  );
  await page.getByRole("button", { name: "Zum Quiz" }).click();
  await page.getByRole("button", { name: "Quiz starten" }).click();
  await expect(page.locator(".question-heading h2")).toHaveText(
    "Finde Deutschland",
  );
  // The quiz must keep the item's Europe viewport instead of overriding it with Welt.
  await expect
    .poll(async () =>
      Number(
        (await page.locator(".mapHost svg").getAttribute("viewBox"))!.split(
          /\s+/,
        )[2],
      ),
    )
    .toBeLessThan(1200);
  const france = page.locator('[data-feature-id="fr"]').first();
  await france.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".feedback")).toContainText(
    "Die richtige Antwort: Deutschland",
  );
  await page.reload();
  await expect(page.locator(".feedback")).toContainText(
    "Die richtige Antwort: Deutschland",
  );
  await expect(page.locator('[data-feature-id="de"]').first()).toHaveClass(
    /is-correct/,
  );
  await expect(page.locator('[data-feature-id="fr"]').first()).toHaveClass(
    /is-wrong/,
  );
  await expect
    .poll(() => [...svgRequests].some((id) => cachedRequests.has(id)))
    .toBe(true);
  await page.getByRole("button", { name: "Ergebnis ansehen" }).click();
  // Avoid leaving a custom review for the existing country's browser scenario.
  const collections = await (
    await request.get("http://127.0.0.1:3101/api/v1/collections", { headers })
  ).json();
  for (const collection of collections) {
    if (collection.title === "Kartenimport")
      await request.delete(
        `http://127.0.0.1:3101/api/v1/collections/${collection.id}`,
        { headers },
      );
  }
});
