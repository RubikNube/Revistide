import { api, loadConnection } from "./api";
import type { GeoGeometry, PackageRef } from "./types";

type Feature = {
  id: string;
  name: string;
  description?: string;
  answer?: string;
  elevation_m?: number;
  length_km?: number;
  population?: number;
  population_year?: number;
  population_area?: string;
  image?: string;
  wikipedia_url?: string;
  shape?: { d?: string; x?: number; y?: number };
  geometry?: GeoGeometry;
};

type Layer = { id: string; label: string; kind: string; items: Feature[] };

export type PackageDocument = {
  title: string;
  bounds: number[];
  layers: Layer[];
  modes: { layer?: string; format: string; label: string }[];
  credits?: string;
  map_credit?: string;
};

const requests = new Map<string, Promise<PackageDocument>>();
let connectionKey = "";

export function loadPackage({ id, version }: PackageRef) {
  const identity = JSON.stringify(loadConnection());
  if (identity !== connectionKey) {
    requests.clear();
    connectionKey = identity;
  }
  const path = `/packages/${encodeURIComponent(id)}/${encodeURIComponent(version)}`;
  let request = requests.get(path);
  if (!request) {
    request = api<PackageDocument>(path).catch((error) => {
      if (requests.get(path) === request) requests.delete(path);
      throw error;
    });
    requests.set(path, request);
  }
  return request;
}
