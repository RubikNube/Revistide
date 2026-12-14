import { afterEach, expect, it, vi } from "vitest";
import { registerPwa } from "./pwa";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("registers the production worker at the configured base", async () => {
  vi.stubEnv("PROD", true);
  vi.stubEnv("BASE_URL", "/Revistide/");
  vi.stubGlobal("isSecureContext", true);
  const register = vi.fn().mockResolvedValue({});
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  await registerPwa();
  expect(register).toHaveBeenCalledWith("/Revistide/sw.js", {
    updateViaCache: "none",
  });
});

it("leaves development, insecure contexts and unsupported browsers usable", async () => {
  vi.stubEnv("PROD", false);
  expect(await registerPwa()).toBeNull();
  vi.stubEnv("PROD", true);
  vi.stubGlobal("isSecureContext", false);
  expect(await registerPwa()).toBeNull();
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("isSecureContext", true);
  expect(await registerPwa()).toBeNull();
});

it("exposes registration failure for the entry point to handle", async () => {
  vi.stubEnv("PROD", true);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: vi.fn().mockRejectedValue(new Error("unavailable")),
    },
  });
  await expect(registerPwa()).rejects.toThrow("unavailable");
});
