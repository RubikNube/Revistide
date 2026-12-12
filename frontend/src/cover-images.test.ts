import { describe, expect, it } from "vitest";
import { coverDimensions, resizeCover } from "./cover-images";
describe("cover image uploads", () => {
  it("preserves proportions for portrait and landscape images without enlarging small images", () => {
    expect(coverDimensions(2048, 1024)).toEqual([1024, 512]);
    expect(coverDimensions(600, 2400)).toEqual([256, 1024]);
    expect(coverDimensions(120, 80)).toEqual([120, 80]);
    expect(coverDimensions(5000, 1)).toEqual([1024, 1]);
  });
  it("rejects unsupported and oversized files before decoding", async () => {
    await expect(
      resizeCover(new File(["<svg/>"], "cover.svg", { type: "image/svg+xml" })),
    ).rejects.toThrow("PNG-, JPEG- oder WebP");
    await expect(
      resizeCover(
        new File([new Uint8Array(10 * 1024 * 1024 + 1)], "cover.png", {
          type: "image/png",
        }),
      ),
    ).rejects.toThrow("10 MiB");
  });
});
