import { describe, expect, it } from "vitest";
import {
  constrainView,
  fitMapBounds,
  isDrag,
  panView,
  zoomView,
} from "./map-zoom.js";
describe("map navigation geometry", () => {
  const bounds = { x: 0, y: 0, width: 1200, height: 600 };
  it("fits a portrait viewport without stretching or clipping the world", () => {
    const fit = fitMapBounds(bounds, 0.75);
    expect(fit.width / fit.height).toBeCloseTo(0.75);
    expect(fit.width).toBeGreaterThanOrEqual(1200);
    expect(fit.height).toBeGreaterThanOrEqual(600);
  });
  it("keeps the pinch anchor fixed, clamps pan and limits zoom", () => {
    const zoomed = zoomView(bounds, bounds, 2, { x: 0.75, y: 0.5 });
    expect(zoomed.x + zoomed.width * 0.75).toBeCloseTo(900);
    expect(zoomed.y + zoomed.height * 0.5).toBeCloseTo(300);
    expect(panView(zoomed, bounds, 99999, 99999)).toEqual({
      x: 600,
      y: 300,
      width: 600,
      height: 300,
    });
    expect(constrainView({ ...bounds, width: 1 }, bounds).width).toBe(
      1200 / 32,
    );
  });
  it("distinguishes a small tap movement from dragging", () => {
    expect(isDrag({ x: 20, y: 20 }, { x: 23, y: 24 })).toBe(false);
    expect(isDrag({ x: 20, y: 20 }, { x: 35, y: 24 })).toBe(true);
  });
});
