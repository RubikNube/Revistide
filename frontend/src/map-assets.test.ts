import { beforeEach, describe, expect, it, vi } from "vitest";
const reference = { id: "test", version: "v1" };
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path data-feature-id="area" /></svg>';
const definition = {
  ...reference,
  title: "Testkarte",
  features: [{ id: "area", label: "Region" }],
  viewports: {},
};
const connection = { origin: "https://maps.example.test", token: "secret" };
beforeEach(() => vi.resetModules());
describe("versioned map assets", () => {
  it("deduplicates requests, sends authentication and allows HTTP caching", async () => {
    const { loadMap } = await import("./map-assets");
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        String(url).endsWith("/svg")
          ? new Response(svg)
          : Response.json(definition),
      );
    const [first, second] = await Promise.all([
      loadMap(reference, connection),
      loadMap(reference, connection),
    ]);
    expect(first).toBe(second);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledWith(
      "https://maps.example.test/api/v1/maps/test/v1/svg",
      expect.objectContaining({
        headers: { Authorization: "Bearer secret" },
        cache: "default",
      }),
    );
    await loadMap(reference, connection);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("loads changed versions and isolates backend and token changes", async () => {
    const { loadMap } = await import("./map-assets");
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        String(url).endsWith("/svg")
          ? new Response(svg)
          : Response.json({
              ...definition,
              version: String(url).split("/").at(-1),
            }),
      );
    await loadMap(reference, connection);
    await loadMap({ ...reference, version: "v2" }, connection);
    await loadMap(reference, {
      ...connection,
      origin: "https://another.example.test",
    });
    await loadMap(reference, { ...connection, token: "new-secret" });
    expect(fetcher).toHaveBeenCalledTimes(8);
  });
  it("evicts failed and malformed responses so retry can succeed", async () => {
    const { loadMap } = await import("./map-assets");
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        String(url).endsWith("/svg")
          ? new Response("broken")
          : Response.json(definition),
      );
    await expect(loadMap(reference, connection)).rejects.toThrow("ungültig");
    fetcher.mockImplementation(async (url) =>
      String(url).endsWith("/svg")
        ? new Response(svg)
        : Response.json(definition),
    );
    expect((await loadMap(reference, connection)).svg).toBe(svg);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it("explains unavailable versions without substituting a current map", async () => {
    const { loadMap } = await import("./map-assets");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("", { status: 404 }),
    );
    await expect(loadMap(reference, connection)).rejects.toThrow("neue Runde");
  });
});
