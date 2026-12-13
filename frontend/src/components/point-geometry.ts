import type { PointFeature } from "../types";

// Equal Earth projection and scale used by the bundled WorldQuiz world map.
export function projectPoint(
  longitude: number,
  latitude: number,
): [number, number] {
  const radians = Math.PI / 180;
  const theta = Math.asin((Math.sqrt(3) / 2) * Math.sin(latitude * radians));
  const t2 = theta * theta,
    t6 = theta ** 6;
  const a1 = 1.340264,
    a2 = -0.081106,
    a3 = 0.000893,
    a4 = 0.003796;
  const x =
    (2 * Math.sqrt(3) * longitude * radians * Math.cos(theta)) /
    (3 * (a1 + 3 * a2 * t2 + t6 * (7 * a3 + 9 * a4 * t2)));
  const y = theta * (a1 + a2 * t2 + t6 * (a3 + a4 * t2));
  return [600 + x * 215, 292 - y * 215];
}
export function pointFeatures(
  items: { id: string; name: string; latitude: number; longitude: number }[],
): PointFeature[] {
  return items.map(({ id, name, latitude, longitude }) => ({
    id,
    label: name,
    latitude,
    longitude,
  }));
}
export function nearestFeature(
  svg: SVGSVGElement,
  x: number,
  y: number,
  fallback: SVGElement,
  river = false,
  root: ParentNode = svg,
): SVGElement {
  const matrix = svg.getScreenCTM?.();
  if (!matrix || typeof DOMPoint === "undefined") return fallback;
  const point = new DOMPoint(x, y).matrixTransform(matrix.inverse());
  let nearest = fallback,
    best = Infinity;
  for (const node of root.querySelectorAll<SVGElement>("[data-feature-id]")) {
    const path = river
      ? node.querySelector(".river-line")?.getAttribute("d")
      : null;
    let distance = Infinity;
    if (path) {
      for (const section of path.split("M").filter(Boolean)) {
        const points = section
          .split("L")
          .map((pair) => pair.split(",").map(Number));
        for (let i = 1; i < points.length; i++) {
          const [sx, sy] = points[i - 1],
            [ex, ey] = points[i];
          const dx = ex - sx,
            dy = ey - sy,
            length = dx * dx + dy * dy;
          const t = length
            ? Math.max(
                0,
                Math.min(
                  1,
                  ((point.x - sx) * dx + (point.y - sy) * dy) / length,
                ),
              )
            : 0;
          distance = Math.min(
            distance,
            Math.hypot(point.x - sx - t * dx, point.y - sy - t * dy),
          );
        }
      }
    } else if (node.dataset.anchorX !== undefined) {
      distance = Math.hypot(
        point.x - Number(node.dataset.anchorX),
        point.y - Number(node.dataset.anchorY),
      );
    }
    if (distance < best || (distance === best && node === fallback)) {
      best = distance;
      nearest = node;
    }
  }
  return nearest;
}

export function createPointMarker(
  point: PointFeature,
  markerStyle?: string,
): SVGGElement {
  const [x, y] = projectPoint(point.longitude, point.latitude);
  const ns = "http://www.w3.org/2000/svg";
  const group = document.createElementNS(ns, "g");
  group.classList.add("marker", "location-marker");
  if (markerStyle) group.classList.add(`location-${markerStyle}`);
  group.dataset.featureId = point.id;
  group.dataset.anchorX = `${x}`;
  group.dataset.anchorY = `${y}`;
  for (const [name, radius] of [
    ["marker-hit", 12],
    ["marker-dot", 3.5],
  ] as const) {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("class", name);
    circle.setAttribute("cx", `${x}`);
    circle.setAttribute("cy", `${y}`);
    circle.setAttribute("r", `${radius}`);
    group.append(circle);
  }
  return group;
}
export function resizeMapMarkers(
  svg: SVGSVGElement,
  width = Number(svg.getAttribute("viewBox")?.split(/[\s,]+/)[2]),
) {
  const screenWidth = svg.getBoundingClientRect().width;
  if (!screenWidth || !Number.isFinite(width)) return;
  const unit = width / screenWidth;
  svg
    .querySelectorAll<SVGElement>(".marker-symbol")
    .forEach((el) =>
      el.setAttribute(
        "transform",
        `translate(${el.dataset.symbolX} ${el.dataset.symbolY}) scale(${unit})`,
      ),
    );
  svg
    .querySelectorAll(".marker-hit, .lake-hit")
    .forEach((el) => el.setAttribute("r", `${12 * unit}`));
  svg
    .querySelectorAll(".marker-dot, .lake-dot")
    .forEach((el) => el.setAttribute("r", `${3.5 * unit}`));
}
