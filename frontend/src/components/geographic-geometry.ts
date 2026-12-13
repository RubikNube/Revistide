import { geoEqualEarth, geoPath, geoArea } from "d3-geo";
import type { GeoGeometry, GeoFeature, GeoSettings, Detail } from "../types";
import { createPointMarker } from "./point-geometry";
export const defaultGeography = (): GeoSettings => ({
  style: {
    color: "#7c76c7",
    point_symbol: "circle",
    line_width: 3.5,
    fill_opacity: 0.35,
  },
  render_plane: "above_land",
  order: 10,
  include_in_mixed: false,
  worldwide: false,
  fields: [],
});
const projection = geoEqualEarth().scale(215).translate([600, 292]);
const path = geoPath(projection).digits(3);
// Keep RFC 7946 data unchanged. D3's spherical renderer uses the opposite ring winding.
function oriented(rings: number[][][]): number[][][] {
  return rings.map((ring, index) => {
    const unwrapped = ring.map((p) => [...p]);
    for (let i = 1; i < unwrapped.length; i++) {
      while (unwrapped[i][0] - unwrapped[i - 1][0] > 180)
        unwrapped[i][0] -= 360;
      while (unwrapped[i][0] - unwrapped[i - 1][0] < -180)
        unwrapped[i][0] += 360;
    }
    let area = 0;
    for (let i = 1; i < unwrapped.length; i++)
      area +=
        unwrapped[i - 1][0] * unwrapped[i][1] -
        unwrapped[i][0] * unwrapped[i - 1][1];
    return (index === 0 ? area > 0 : area < 0) ? [...ring].reverse() : ring;
  });
}
export function renderGeometry(geometry: GeoGeometry): GeoGeometry {
  if (geometry.type === "Polygon")
    return { ...geometry, coordinates: oriented(geometry.coordinates) };
  if (geometry.type === "MultiPolygon")
    return { ...geometry, coordinates: geometry.coordinates.map(oriented) };
  return geometry;
}
// Geometry, not category names or IDs, determines overlap behavior.
export function sortGeographicFeatures(features: GeoFeature[]): GeoFeature[] {
  const kind = (f: GeoFeature) =>
    f.geometry.type.includes("Point")
      ? 2
      : f.geometry.type.includes("LineString")
        ? 1
        : 0;
  return features
    .map((feature, index) => ({
      feature,
      index,
      kind: kind(feature),
      area: kind(feature) === 0 ? geoArea(renderGeometry(feature.geometry)) : 0,
    }))
    .sort(
      (a, b) =>
        a.kind - b.kind ||
        Number(a.feature.properties.selection_priority || 0) -
          Number(b.feature.properties.selection_priority || 0) ||
        b.area - a.area ||
        a.index - b.index,
    )
    .map((entry) => entry.feature);
}
export function geographicPath(geometry: GeoGeometry) {
  return path(renderGeometry(geometry)) || "";
}
export function detailRows(
  feature: GeoFeature,
  settings: GeoSettings,
): Detail[] {
  return settings.fields
    .filter(
      (f) =>
        feature.properties[f.key] !== undefined &&
        feature.properties[f.key] !== null,
    )
    .map((f) => ({
      label: f.label,
      value: feature.properties[f.key],
      unit: f.unit,
    }));
}
export function detailText(value: unknown): string {
  if (Array.isArray(value)) return value.map(detailText).join(" · ");
  if (typeof value === "number")
    return new Intl.NumberFormat("de-DE", { maximumFractionDigits: 6 }).format(
      value,
    );
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value ?? "");
}
export function createGeographicFeature(
  feature: GeoFeature,
  settings: GeoSettings,
): SVGGElement {
  const ns = "http://www.w3.org/2000/svg";
  const group = document.createElementNS(ns, "g");
  const g = feature.geometry;
  group.dataset.featureId = feature.id;
  group.classList.add("geographic-feature");
  group.style.setProperty("--geo-color", settings.style.color);
  group.style.setProperty("--geo-line-width", `${settings.style.line_width}`);
  group.style.setProperty("--geo-opacity", `${settings.style.fill_opacity}`);
  group.dataset.geometryKind = g.type.includes("Point")
    ? "point"
    : g.type.includes("LineString")
      ? "line"
      : "polygon";
  function marker(coordinates: number[], anchor = false) {
    const node = createPointMarker({
      id: feature.id,
      label: feature.properties.name,
      longitude: coordinates[0],
      latitude: coordinates[1],
    });
    node.removeAttribute("data-feature-id");
    if (anchor) node.classList.add("geometry-anchor");
    group.dataset.anchorX = node.dataset.anchorX;
    group.dataset.anchorY = node.dataset.anchorY;
    const symbol = settings.style.point_symbol;
    if (symbol !== "circle" && !anchor) {
      node.querySelector(".marker-dot")!.setAttribute("display", "none");
      const shape = document.createElementNS(ns, "path");
      shape.setAttribute("class", "marker-symbol");
      shape.setAttribute(
        "d",
        symbol === "triangle"
          ? "M0,-5L4.5,3.5L-4.5,3.5Z"
          : symbol === "square"
            ? "M-4,-4H4V4H-4Z"
            : "M0,-5L4,0L0,5L-4,0Z",
      );
      shape.dataset.symbolX = node.dataset.anchorX;
      shape.dataset.symbolY = node.dataset.anchorY;
      shape.setAttribute(
        "transform",
        `translate(${node.dataset.anchorX} ${node.dataset.anchorY})`,
      );
      node.append(shape);
    }
    group.append(node);
  }
  if (g.type === "Point") marker(g.coordinates);
  else if (g.type === "MultiPoint") for (const p of g.coordinates) marker(p);
  else {
    const shape = document.createElementNS(ns, "path");
    shape.setAttribute("d", geographicPath(g));
    shape.setAttribute(
      "class",
      group.dataset.geometryKind === "line"
        ? "geometry-line"
        : "geometry-polygon",
    );
    shape.setAttribute("fill-rule", "nonzero");
    group.append(shape);
    if (group.dataset.geometryKind === "line") {
      const hit = shape.cloneNode(true) as SVGPathElement;
      hit.setAttribute("class", "geometry-hit");
      group.append(hit);
    }
    const anchor = feature.properties.label_coordinates;
    if (
      Array.isArray(anchor) &&
      anchor.length >= 2 &&
      anchor.every((n) => typeof n === "number")
    )
      marker(anchor as number[], true);
  }
  return group;
}
const lineSegments = new WeakMap<Element, number[][][]>();
export function nearestGeographic(
  svg: SVGSVGElement,
  root: ParentNode,
  event: MouseEvent,
  fallback: SVGElement,
) {
  const matrix = svg.getScreenCTM?.();
  if (!matrix || typeof DOMPoint === "undefined") return fallback;
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(
    matrix.inverse(),
  );
  const kind = fallback.dataset.geometryKind;
  let best = Infinity,
    nearest = fallback;
  for (const node of root.querySelectorAll<SVGElement>(
    "[data-geometry-kind]",
  )) {
    if (node.dataset.geometryKind !== kind) continue;
    let distance = Infinity;
    if (kind === "line") {
      const shape = node.querySelector(".geometry-line");
      if (!shape) continue;
      let sections = lineSegments.get(shape);
      if (!sections) {
        sections = (shape.getAttribute("d") || "")
          .split("M")
          .filter(Boolean)
          .map((part) =>
            part.split("L").map((pair) => pair.split(",").map(Number)),
          );
        lineSegments.set(shape, sections);
      }
      for (const section of sections)
        for (let i = 1; i < section.length; i++) {
          const [x, y] = section[i - 1],
            [ex, ey] = section[i];
          const dx = ex - x,
            dy = ey - y,
            len = dx * dx + dy * dy;
          const t = len
            ? Math.max(0, Math.min(1, ((p.x - x) * dx + (p.y - y) * dy) / len))
            : 0;
          distance = Math.min(
            distance,
            Math.hypot(p.x - x - t * dx, p.y - y - t * dy),
          );
        }
    } else {
      for (const circle of node.querySelectorAll(".marker-hit"))
        distance = Math.min(
          distance,
          Math.hypot(
            p.x - Number(circle.getAttribute("cx")),
            p.y - Number(circle.getAttribute("cy")),
          ),
        );
    }
    if (distance < best || (distance === best && node === fallback)) {
      best = distance;
      nearest = node;
    }
  }
  return nearest;
}
