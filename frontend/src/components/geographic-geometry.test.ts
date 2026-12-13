import { describe, expect, it } from "vitest";
import {
  createGeographicFeature,
  defaultGeography,
  detailRows,
  geographicPath,
  renderGeometry,
} from "./geographic-geometry";
import { validGeometry } from "./geo-validation";
import type { GeoFeature, GeoGeometry } from "../types";
describe("generic geographic geometry", () => {
  it("clips dateline-crossing lines into separate visible parts", () => {
    const path = geographicPath({
      type: "LineString",
      coordinates: [
        [170, 10],
        [-170, 10],
      ],
    });
    expect(path.split("M").filter(Boolean)).toHaveLength(2);
    expect(path).not.toContain("NaN");
  });
  it("adapts polygon winding without changing imported coordinates or holes", () => {
    const g: GeoGeometry = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
        [
          [2, 2],
          [2, 4],
          [4, 4],
          [4, 2],
          [2, 2],
        ],
      ],
    };
    const original = JSON.stringify(g);
    expect(validGeometry(g)).toBe(true);
    expect(renderGeometry(g)).not.toEqual(g);
    expect(geographicPath(g).split("M").filter(Boolean)).toHaveLength(2);
    expect(JSON.stringify(g)).toBe(original);
    expect(
      validGeometry({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
          ],
        ],
      }),
    ).toBe(false);
  });
  it("renders multipart points as one target with collection-defined symbols and details", () => {
    const feature: GeoFeature = {
      type: "Feature",
      id: "sights",
      geometry: {
        type: "MultiPoint",
        coordinates: [
          [0, 0],
          [10, 10],
        ],
      },
      properties: { name: "Sights", height: 120 },
    };
    const settings = defaultGeography();
    settings.style.point_symbol = "diamond";
    settings.fields = [{ key: "height", label: "Höhe", unit: "m" }];
    const group = createGeographicFeature(feature, settings);
    expect(group.dataset.featureId).toBe("sights");
    expect(group.querySelectorAll(".marker-symbol")).toHaveLength(2);
    expect(group.querySelectorAll("[data-feature-id]")).toHaveLength(0);
    expect(detailRows(feature, settings)).toEqual([
      { label: "Höhe", value: 120, unit: "m" },
    ]);
  });
});

it("places smaller polygons over larger ones and keeps lines and points on top", async () => {
  const { sortGeographicFeatures } = await import("./geographic-geometry");
  const feature = (id: string, geometry: GeoGeometry): GeoFeature => ({
    type: "Feature",
    id,
    geometry,
    properties: { name: id },
  });
  const point = feature("a-point", { type: "Point", coordinates: [1, 1] });
  const large = feature("z-large", {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ],
  });
  const small = feature("b-small", {
    type: "Polygon",
    coordinates: [
      [
        [1, 1],
        [2, 1],
        [2, 2],
        [1, 2],
        [1, 1],
      ],
    ],
  });
  const line = feature("c-line", {
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 1],
    ],
  });
  expect(
    sortGeographicFeatures([point, small, line, large]).map((f) => f.id),
  ).toEqual(["z-large", "b-small", "c-line", "a-point"]);
});
