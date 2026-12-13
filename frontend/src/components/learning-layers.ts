import type {
  LearningLayer,
  ResolvedLearningLayer,
  LearningFeature,
} from "../types";
import {
  createGeographicFeature,
  nearestGeographic,
  defaultGeography,
  sortGeographicFeatures,
} from "./geographic-geometry";
import {
  createPointMarker,
  nearestFeature,
  resizeMapMarkers,
} from "./point-geometry";
export const COUNTRY_LAYER = "world:country";
export function learningKey(layerId: string, featureId: string) {
  return JSON.stringify([layerId, featureId]);
}
export function layerColor(layer: LearningLayer) {
  if (layer.color) return layer.color;
  let hash = 0;
  for (const char of layer.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `hsl(${hash % 360} 65% 58%)`;
}
const caches = new WeakMap<
  SVGSVGElement,
  Map<string, { layer: ResolvedLearningLayer; group: SVGGElement }>
>();
function decorate(
  node: SVGElement,
  feature: LearningFeature,
  layer: LearningLayer,
) {
  node.dataset.learningLayer = layer.id;
  node.dataset.learningKey = learningKey(layer.id, feature.id);
  node.setAttribute("role", "button");
  node.setAttribute("tabindex", "0");
  node.setAttribute("aria-label", `${feature.label} · ${layer.title}`);
  node.classList.add("map-feature");
  if (feature.anchor) {
    node.dataset.anchorX = `${feature.anchor[0]}`;
    node.dataset.anchorY = `${feature.anchor[1]}`;
  }
}
export function syncLearningLayers(
  svg: SVGSVGElement,
  layers: ResolvedLearningLayer[],
  enabled: string[],
) {
  const active = new Set(enabled);
  const countries = layers.find((layer) => layer.id === COUNTRY_LAYER);
  // Country polygons remain a land mask even with country selection switched off.
  const countryIndex = new Map(countries?.features.map((f) => [f.id, f]));
  svg.querySelectorAll<SVGElement>("[data-feature-id]").forEach((node) => {
    if (
      node.dataset.learningLayer &&
      node.dataset.learningLayer !== COUNTRY_LAYER
    )
      return;
    const feature = countryIndex.get(node.dataset.featureId!);
    if (!feature || !countries) return;
    decorate(node, feature, countries);
    const enabled = active.has(COUNTRY_LAYER);
    node.classList.toggle("learning-country-muted", !enabled);
    node.classList.toggle("map-feature", enabled);
    if (!enabled) {
      node.removeAttribute("role");
      node.setAttribute("tabindex", "-1");
      node.classList.remove("is-selected");
    }
  });
  let cache = caches.get(svg);
  if (!cache) {
    cache = new Map();
    caches.set(svg, cache);
  }
  const known = new Set(layers.map((l) => l.id));
  for (const [id, entry] of cache)
    if (!known.has(id)) {
      entry.group.remove();
      cache.delete(id);
    }
  const order = (layer: LearningLayer) =>
    layer.geography?.order ??
    (layer.kind === "point_location"
      ? 30
      : layer.selection === "river"
        ? 20
        : 10);
  const belowLand = (layer: LearningLayer) =>
    layer.geography?.render_plane === "below_land";
  const landStart =
    [...svg.childNodes].find(
      (node) =>
        !(node instanceof Element && node.hasAttribute("data-layer-id")),
    ) || null;
  for (const layer of layers
    .filter((l) => l.kind !== "country")
    .sort((a, b) => order(a) - order(b))) {
    let entry = cache.get(layer.id);
    if (!entry || entry.layer !== layer) {
      entry?.group.remove();
      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      group.dataset.layerId = layer.id;
      group.classList.add("learning-overlay");
      group.style.setProperty("--layer-color", layerColor(layer));
      const index = new Map(layer.features.map((f) => [f.id, f]));
      if (layer.kind === "geographic") {
        const geographic = layer.features.flatMap((f) =>
          f.geometry
            ? [
                {
                  type: "Feature" as const,
                  id: f.id,
                  geometry: f.geometry,
                  properties: f.properties || { name: f.label },
                },
              ]
            : [],
        );
        for (const feature of sortGeographicFeatures(geographic)) {
          const node = createGeographicFeature(
            feature,
            layer.geography || defaultGeography(),
          );
          decorate(node, index.get(feature.id)!, layer);
          group.append(node);
        }
      } else if (layer.kind === "point_location") {
        for (const feature of layer.features) {
          if (feature.latitude === undefined || feature.longitude === undefined)
            continue;
          const node = createPointMarker({
            id: feature.id,
            label: feature.label,
            latitude: feature.latitude,
            longitude: feature.longitude,
          });
          decorate(node, feature, layer);
          group.append(node);
        }
      } else if (layer.svg) {
        const source = new DOMParser().parseFromString(
          layer.svg,
          "image/svg+xml",
        );
        for (const original of source.querySelectorAll<SVGElement>(
          "[data-feature-id]",
        )) {
          const feature = index.get(original.dataset.featureId!);
          if (!feature) continue;
          const node = document.importNode(original, true);
          decorate(node, feature, layer);
          group.append(node);
        }
      }
      entry = { layer, group };
      cache.set(layer.id, entry);
    }
    if (belowLand(layer)) svg.insertBefore(entry.group, landStart);
    else svg.append(entry.group);
    if (active.has(layer.id)) {
      entry.group.removeAttribute("hidden");
      entry.group.removeAttribute("aria-hidden");
    } else {
      entry.group.setAttribute("hidden", "hidden");
      entry.group.setAttribute("aria-hidden", "true");
    }
    entry.group
      .querySelectorAll("[data-feature-id]")
      .forEach((node) =>
        node.setAttribute("tabindex", active.has(layer.id) ? "0" : "-1"),
      );
  }
  resizeMapMarkers(svg);
}
export function learningTarget(
  svg: SVGSVGElement,
  event: Event,
  layers: ResolvedLearningLayer[],
  enabled: string[],
) {
  let node = (event.target as Element).closest<SVGElement>("[data-feature-id]");
  const layer = layers.find(
    (layer) => layer.id === node?.dataset.learningLayer,
  );
  if (!node || !layer || !enabled.includes(layer.id)) return;
  if (
    layer.kind === "geographic" &&
    event instanceof MouseEvent &&
    event.detail > 0 &&
    (node.dataset.geometryKind !== "polygon" ||
      (event.target as Element).matches(".geometry-anchor .marker-hit"))
  ) {
    node = nearestGeographic(
      svg,
      node.closest("[data-layer-id]") || svg,
      event,
      node,
    );
  }
  if (
    event instanceof MouseEvent &&
    event.detail > 0 &&
    (layer.selection === "river" ||
      layer.kind === "point_location" ||
      (layer.selection === "anchor" &&
        (event.target as Element).matches(".lake-hit")))
  ) {
    const root = node.closest("[data-layer-id]") || svg;
    node = nearestFeature(
      svg,
      event.clientX,
      event.clientY,
      node,
      layer.selection === "river",
      root,
    );
  }
  return node.dataset.learningKey;
}
