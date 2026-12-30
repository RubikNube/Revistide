import type { PackageDocument } from "../package-assets";
import { pointSymbols } from "./geographic-geometry";

export function learningMarker(id: string) {
  switch (id) {
    case "city":
      return { color: "#a971dc", path: undefined };
    case "mountain":
      return { color: "#bf934d", path: pointSymbols.triangle };
    case "sight":
      return { color: "#007967", path: pointSymbols.diamond };
  }
}

type Point = { x: number; y: number };

// Keep the 11-unit pointer targets separate, even when two places
// have almost identical coordinates. Only move points in learning mode.
export function learningOffsets(doc: PackageDocument, active: string[]) {
  const offsets = new Map<string, Point>();
  const occupied: Point[] = [];
  const [left, top, width, height] = doc.bounds;
  const layers = doc.layers.filter(
    (l) => l.kind === "point" && active.includes(l.id),
  );
  const free = (p: Point) =>
    occupied.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 22);
  for (const layer of layers) {
    if (layer.id === "city" || layer.id === "sight") continue;
    for (const { shape } of layer.items) {
      if (shape?.x != null && shape.y != null)
        occupied.push({ x: shape.x, y: shape.y });
    }
  }
  for (const id of ["city", "sight"]) {
    const layer = layers.find((l) => l.id === id);
    for (const { id: key, shape } of layer?.items ?? []) {
      if (shape?.x == null || shape.y == null) continue;
      const { x, y } = shape;
      let point = { x, y };
      if (!free(point)) {
        // Try the closest positions first, facing away from the nearest marker.
        const distance = (p: Point) => Math.hypot(p.x - x, p.y - y);
        const near = occupied.reduce((a, b) =>
          distance(a) < distance(b) ? a : b,
        );
        const angle = Math.atan2(y - near.y, x - near.x);
        search: for (let r = 4; r <= 36; r += 4) {
          for (let i = 0; i < 16; i++) {
            const a = angle + (i * Math.PI) / 8;
            const candidate = {
              x: x + r * Math.cos(a),
              y: y + r * Math.sin(a),
            };
            if (
              candidate.x < left + 7 ||
              candidate.x > left + width - 7 ||
              candidate.y < top + 7 ||
              candidate.y > top + height - 7 ||
              !free(candidate)
            )
              continue;
            point = candidate;
            offsets.set(key, point);
            break search;
          }
        }
      }
      occupied.push(point);
    }
  }
  return offsets;
}
