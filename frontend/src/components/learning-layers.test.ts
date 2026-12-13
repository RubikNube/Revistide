import { describe, expect, it } from "vitest";
import { defaultGeography } from "./geographic-geometry";
import type { ResolvedLearningLayer } from "../types";
import {
  learningKey,
  learningTarget,
  syncLearningLayers,
  layerColor,
} from "./learning-layers";
const country: ResolvedLearningLayer = {
  id: "world:country",
  title: "Länder",
  builtin: true,
  kind: "country",
  selection: "shape",
  features: [{ id: "de", label: "Deutschland" }],
};
const point = (id: string): ResolvedLearningLayer => ({
  id,
  title: id,
  builtin: false,
  kind: "point_location",
  selection: "anchor",
  features: [{ id: "de", label: "Turm", latitude: 48, longitude: 2 }],
});
function click(target: Element) {
  const event = new MouseEvent("click");
  Object.defineProperty(event, "target", { value: target });
  return event;
}
describe("learning map composition", () => {
  it("keeps colliding feature IDs separate, hides disabled layers and preserves the land mask", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = '<path class="country" data-feature-id="de"/>';
    svg.setAttribute("viewBox", "400 50 300 150");
    const land = svg.firstElementChild!;
    const a = point("collection:a"),
      b = point("collection:b");
    const marine: ResolvedLearningLayer = {
      id: "world:marine",
      geography: { ...defaultGeography(), render_plane: "below_land" },
      title: "Meere",
      builtin: true,
      kind: "map",
      selection: "shape",
      features: [
        { id: "ocean", label: "Ozean" },
        { id: "sea", label: "Meer" },
      ],
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><g data-feature-id="ocean"><path/></g><g data-feature-id="sea"><path/></g><path class="country"/></svg>',
    };
    const layers = [country, a, b, marine],
      enabled = layers.map((l) => l.id);
    syncLearningLayers(svg, layers, enabled);
    const first = svg.querySelector(
      '[data-layer-id="collection:a"] [data-feature-id="de"]',
    )!;
    const second = svg.querySelector(
      '[data-layer-id="collection:b"] [data-feature-id="de"]',
    )!;
    expect(learningTarget(svg, click(land), layers, enabled)).toBe(
      learningKey(country.id, "de"),
    );
    expect(learningTarget(svg, click(first), layers, enabled)).toBe(
      learningKey(a.id, "de"),
    );
    expect(learningTarget(svg, click(second), layers, enabled)).toBe(
      learningKey(b.id, "de"),
    );
    expect(svg.firstElementChild).toHaveAttribute("data-layer-id", marine.id);
    expect(
      svg.querySelector('[data-layer-id="world:marine"]')!.children,
    ).toHaveLength(2);
    const group = first.parentElement!;
    const remaining = [b.id, marine.id];
    syncLearningLayers(svg, layers, remaining);
    expect(first.parentElement).toBe(group);
    expect(group).toHaveAttribute("hidden");
    expect(first).toHaveAttribute("tabindex", "-1");
    expect(land).not.toHaveAttribute("role");
    expect(svg.contains(land)).toBe(true);
    expect(learningTarget(svg, click(land), layers, remaining)).toBeUndefined();
    expect(
      learningTarget(svg, click(first), layers, remaining),
    ).toBeUndefined();
    expect(svg).toHaveAttribute("viewBox", "400 50 300 150");
    syncLearningLayers(svg, [country, b, marine], remaining);
    expect(svg.contains(group)).toBe(false);
    expect(layerColor(a)).toBe(layerColor({ ...a, title: "Umbenannt" }));
    expect(layerColor(a)).not.toBe(layerColor(b));
  });
});
