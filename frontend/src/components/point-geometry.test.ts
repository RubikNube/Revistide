import { describe, expect, it } from "vitest";
import { pointFeatures, projectPoint, nearestFeature } from "./point-geometry";

describe("geographic point projection", () => {
  it.each([
    [37.359167, -3.066667, 720.7, 305.35],
    [31.248022, 30.051906, 694.47, 164.31],
    [0, 0, 600, 292],
  ])("matches WorldQuiz anchor at %s, %s", (lon, lat, x, y) => {
    const point = projectPoint(lon, lat);
    expect(point[0]).toBeCloseTo(x, 2);
    expect(point[1]).toBeCloseTo(y, 2);
  });
  it("keeps poles and the antimeridian finite and preserves independent IDs", () => {
    for (const latitude of [-90, 90])
      for (const longitude of [-180, 180]) {
        expect(projectPoint(longitude, latitude).every(Number.isFinite)).toBe(
          true,
        );
      }
    expect(
      pointFeatures([
        { id: "a", name: "Sight", latitude: 10, longitude: 20 },
        { id: "b", name: "Mountain", latitude: 10, longitude: 20 },
      ]).map((p) => p.id),
    ).toEqual(["a", "b"]);
  });
  it("preserves the selected marker when screen geometry is unavailable", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "g");
    expect(nearestFeature(svg, 0, 0, marker)).toBe(marker);
  });
});

it("resolves nearby anchors and disconnected river courses using map coordinates", async () => {
  const { vi } = await import("vitest");
  class Point {
    constructor(
      public x: number,
      public y: number,
    ) {}
    matrixTransform() {
      return this;
    }
  }
  vi.stubGlobal("DOMPoint", Point);
  try {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    Object.defineProperty(svg, "getScreenCTM", {
      value: () => ({ inverse: () => ({}) }),
    });
    svg.innerHTML =
      '<g data-feature-id="a" data-anchor-x="0" data-anchor-y="0"/><g data-feature-id="b" data-anchor-x="30" data-anchor-y="0"/>';
    const a = svg.children[0] as SVGElement,
      b = svg.children[1] as SVGElement;
    expect(nearestFeature(svg, 29, 0, a)).toBe(b);
    expect(nearestFeature(svg, 15, 0, a)).toBe(a);
    a.innerHTML = '<path class="river-line" d="M0,0L10,0M0,100L10,100"/>';
    b.innerHTML = '<path class="river-line" d="M0,60L10,60"/>';
    expect(nearestFeature(svg, 5, 50, a, true)).toBe(b);
  } finally {
    vi.unstubAllGlobals();
  }
});
