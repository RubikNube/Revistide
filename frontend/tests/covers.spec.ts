import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

for (const kind of ["collection", "map-collection"]) {
  test(`covers resize, persist, export, cancel and remove (${kind})`, async ({
    page,
    request,
  }) => {
    const headers = { Authorization: "Bearer e2e-token" };
    const document = JSON.parse(
      readFileSync(
        new URL(`../../examples/${kind}.json`, import.meta.url),
        "utf8",
      ),
    );
    document.title = `Titelbild-Test-${kind}-${test.info().project.name}`;
    const created = await (
      await request.post("http://127.0.0.1:3101/api/v1/collections", {
        headers,
        data: document,
      })
    ).json();
    await page.addInitScript(() =>
      localStorage.setItem(
        "revistide.connection",
        JSON.stringify({ origin: "", token: "e2e-token" }),
      ),
    );
    await page.goto("/");
    await page.getByRole("button", { name: /Meine Listen/ }).click();
    const card = page.locator(".collection-card").filter({
      has: page.getByRole("heading", { name: document.title, exact: true }),
    });
    await expect(card).toBeVisible();
    await expect(card.locator("img")).toHaveCount(0);
    // Generate a real oversized raster so this exercises browser decoding and encoding.
    const raster = await page.evaluate((portrait) => {
      const canvas = window.document.createElement("canvas");
      canvas.width = portrait ? 900 : 1800;
      canvas.height = portrait ? 1800 : 900;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "#73a7cb";
      context.fillRect(0, 0, 1800, 900);
      context.fillStyle = "#164025";
      context.fillRect(0, 450, 1800, 450);
      return canvas.toDataURL("image/png").split(",")[1];
    }, kind === "map-collection");
    await card.getByRole("button", { name: "Titelbild", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Bild hochladen").setInputFiles({
      name: "landscape.png",
      mimeType: "image/png",
      buffer: Buffer.from(raster, "base64"),
    });
    await expect(dialog.locator("img")).toHaveAttribute(
      "src",
      /^data:image\/(webp|jpeg);base64,/,
    );
    const preview = page.locator(".image-dialog");
    await dialog.locator("img").click();
    await expect(preview).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("button", { name: "Speichern", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    const cover = card.locator("img");
    await expect(cover).toBeVisible();
    await expect(cover).toHaveCSS("height", "160px");
    await expect(cover).toHaveJSProperty(
      "naturalWidth",
      kind === "map-collection" ? 512 : 1024,
    );
    await expect(cover).toHaveJSProperty(
      "naturalHeight",
      kind === "map-collection" ? 1024 : 512,
    );
    await cover.click();
    await expect(preview).toBeVisible();
    await preview.getByRole("button", { name: "Bild schließen" }).click();
    await expect(preview).toHaveCount(0);
    const dimensions = await cover.boundingBox();
    const cardBounds = await card.boundingBox();
    expect(Math.abs(dimensions!.width - cardBounds!.width)).toBeLessThan(3);
    expect(
      await page.evaluate(
        () => window.document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const exported = await (
      await request.get(
        `http://127.0.0.1:3101/api/v1/collections/${created.id}/export`,
        { headers },
      )
    ).json();
    expect(
      Buffer.from(exported.cover_image.split(",")[1], "base64").length,
    ).toBeLessThanOrEqual(512 * 1024);
    const imported = await request.post(
      "http://127.0.0.1:3101/api/v1/collections/import",
      { headers, data: exported },
    );
    expect(imported.status()).toBe(201);
    const importedCollection = await imported.json();
    expect(importedCollection.cover_image).toBe(exported.cover_image);
    await request.delete(
      `http://127.0.0.1:3101/api/v1/collections/${importedCollection.id}`,
      { headers },
    );
    await page.reload();
    await page.getByRole("button", { name: /Meine Listen/ }).click();
    await expect(cover).toBeVisible();
    await card.getByRole("button", { name: "Titelbild", exact: true }).click();
    await dialog.getByRole("button", { name: "Titelbild entfernen" }).click();
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(cover).toBeVisible();
    // A failed remote image must collapse the cover area.
    await page.route("https://images.example.org/missing.png", (route) =>
      route.abort(),
    );
    await card.getByRole("button", { name: "Titelbild", exact: true }).click();
    await dialog
      .getByLabel("Bild-URL (HTTPS)")
      .fill("https://images.example.org/missing.png");
    await dialog
      .getByRole("button", { name: "Speichern", exact: true })
      .click();
    await expect(cover).toHaveCount(0);
    await card.getByRole("button", { name: "Titelbild", exact: true }).click();
    await dialog.getByRole("button", { name: "Titelbild entfernen" }).click();
    await dialog
      .getByRole("button", { name: "Speichern", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    expect(
      (
        await (
          await request.get(
            `http://127.0.0.1:3101/api/v1/collections/${created.id}`,
            { headers },
          )
        ).json()
      ).cover_image,
    ).toBeNull();
    await request.delete(
      `http://127.0.0.1:3101/api/v1/collections/${created.id}`,
      { headers },
    );
  });
}
