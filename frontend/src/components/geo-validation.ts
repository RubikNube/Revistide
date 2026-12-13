import type { GeoGeometry } from "../types";
export const geometryTypes = [
  "Point",
  "MultiPoint",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
] as const;
export function validGeometry(g: unknown): g is GeoGeometry {
  if (!g || typeof g !== "object") return false;
  const { type, coordinates } = g as { type?: string; coordinates?: unknown };
  const position = (p: unknown): p is number[] =>
    Array.isArray(p) &&
    p.length >= 2 &&
    p.length <= 3 &&
    p.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90;
  const line = (p: unknown) =>
    Array.isArray(p) && p.length >= 2 && p.every(position);
  const ring = (p: unknown) =>
    line(p) &&
    (p as number[][]).length >= 4 &&
    JSON.stringify((p as number[][])[0]) ===
      JSON.stringify((p as number[][]).at(-1));
  const polygon = (p: unknown) =>
    Array.isArray(p) && p.length > 0 && p.every(ring);
  switch (type) {
    case "Point":
      return position(coordinates);
    case "MultiPoint":
      return (
        Array.isArray(coordinates) &&
        coordinates.length > 0 &&
        coordinates.every(position)
      );
    case "LineString":
      return line(coordinates);
    case "MultiLineString":
      return (
        Array.isArray(coordinates) &&
        coordinates.length > 0 &&
        coordinates.every(line)
      );
    case "Polygon":
      return polygon(coordinates);
    case "MultiPolygon":
      return (
        Array.isArray(coordinates) &&
        coordinates.length > 0 &&
        coordinates.every(polygon)
      );
    default:
      return false;
  }
}
