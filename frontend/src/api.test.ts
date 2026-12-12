import { describe, expect, it, vi } from "vitest";
import { api, loadConnection, saveConnection } from "./api";
describe("backend connection", () => {
  it("uses the configured backend and sends the token in a header", async () => {
    saveConnection({ origin: "https://api.example.test/", token: "secret" });
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
    expect(await api("/collections")).toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.example.test/api/v1/collections",
      expect.objectContaining({
        headers: { Authorization: "Bearer secret" },
        cache: "no-store",
      }),
    );
    expect(loadConnection().origin).toBe("https://api.example.test");
  });
  it("rejects non-origin and unsafe addresses", () => {
    expect(() =>
      saveConnection({
        origin: "https://user:password@example.test",
        token: "",
      }),
    ).toThrow();
    expect(() =>
      saveConnection({ origin: "https://example.test/api", token: "" }),
    ).toThrow();
    expect(() =>
      saveConnection({ origin: "javascript:alert(1)", token: "" }),
    ).toThrow();
  });
  it("explains unauthorized and unreachable connections", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response('{"error":"Token ungültig"}', { status: 401 }),
      )
      .mockRejectedValueOnce(new TypeError("network"));
    await expect(api("/progress")).rejects.toThrow("Token ungültig");
    await expect(api("/progress")).rejects.toThrow("Backend nicht erreichbar");
  });
});
