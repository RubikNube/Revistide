import { expect, test } from "@playwright/test";
for (const base of ["/", "/Revistide/"]) {
  test(`production PWA at ${base}: offline launch and deferred update`, async ({
    page,
    context,
    request,
  }) => {
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      return route.fulfill({
        json: path.endsWith("/collections")
          ? [
              {
                id: "test",
                title: "Test",
                items: [],
                task_type: "multiple_choice",
              },
            ]
          : path.endsWith("/sessions/active")
            ? {
                id: "open-session",
                mode: "quiz",
                region: "Welt",
                cursor: 0,
                completed: false,
                collection_id: "test",
                questions: [
                  {
                    id: "q",
                    task_type: "multiple_choice",
                    prompt: "Offene Frage",
                    options: [{ id: "a", label: "Paris" }],
                    response: null,
                  },
                ],
              }
            : { reviews: [] },
      });
    });
    await page.goto(base);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
      .toBe(true);
    await expect(
      page.getByRole("heading", { name: "Offene Frage" }),
    ).toBeVisible();
    await expect(page.locator(".pwa-status")).toContainText(
      "App-Oberfläche offline verfügbar",
    );
    await page.evaluate(() => {
      window.dispatchEvent(
        Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
          prompt: () => Promise.resolve(),
        }),
      );
    });
    await expect(
      page.getByRole("button", { name: "App installieren" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "App installieren" }).click();
    await expect(
      page.getByRole("button", { name: "App installieren" }),
    ).toHaveCount(0);
    const manifest = await page
      .locator('link[rel="manifest"]')
      .evaluate(async (link: HTMLLinkElement) => ({
        data: await (await fetch(link.href)).json(),
        url: link.href,
      }));
    expect(manifest.data.name).toBe("Revistide");
    expect(new URL(manifest.data.scope, manifest.url).pathname).toBe(base);
    for (const icon of manifest.data.icons)
      expect(
        (await request.get(new URL(icon.src, manifest.url).href)).ok(),
      ).toBe(true);
    await page.evaluate(() => {
      localStorage.setItem("revistide.theme", "dark");
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "saved-token" }),
      );
      (window as unknown as Record<string, unknown>).pwaMarker = "open-round";
    });
    await request.post(`/__pwa_update?base=${encodeURIComponent(base)}`);
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.getRegistration())!.update();
    });
    await expect
      .poll(() =>
        page.evaluate(
          async () =>
            !!(await navigator.serviceWorker.getRegistration())?.waiting,
        ),
      )
      .toBe(true);
    expect(
      await page.evaluate(
        () => (window as unknown as Record<string, unknown>).pwaMarker,
      ),
    ).toBe("open-round");
    await expect(
      page.getByRole("heading", { name: "Offene Frage" }),
    ).toBeVisible();
    await page.goto("about:blank");
    await page.goto(base);
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return (
            !!registration?.active &&
            !registration.waiting &&
            (await caches.keys()).some((name) => name.includes("-update-"))
          );
        }),
      )
      .toBe(true);
    await page.unroute("**/api/**");
    await context.setOffline(true);
    await page.goto(`${base}?offline=1`);
    await expect(
      page.getByRole("heading", { name: "Länder und Fragenlisten" }),
    ).toBeVisible();
    await expect(page.locator(".pwa-status")).toContainText(
      "Zum Lernen brauchst du eine Verbindung zum Backend",
    );
    await expect(page.getByRole("alert")).toContainText(
      "Backend nicht erreichbar",
    );
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem("revistide.connection")!).token,
      ),
    ).toBe("saved-token");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const cachedPaths = await page.evaluate(async () =>
      (
        await Promise.all(
          (await caches.keys()).map(async (key) =>
            (await (await caches.open(key)).keys()).map(
              (request) => request.url,
            ),
          ),
        )
      ).flat(),
    );
    expect(cachedPaths.some((path) => path.includes("/api/"))).toBe(false);
    await page.screenshot({ path: test.info().outputPath("offline-app.png") });
    await context.setOffline(false);
    await page.reload();
    await expect(page.locator(".pwa-status")).toContainText(
      "App-Oberfläche offline verfügbar",
    );
  });
}
