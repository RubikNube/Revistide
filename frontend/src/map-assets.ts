import { loadConnection, type Connection } from "./api";
import type { MapDefinition, MapReference } from "./types";

const requests = new Map<
  string,
  Promise<{ definition: MapDefinition; svg: string }>
>();
let connectionKey = "";
async function fetchAsset(
  connection: Connection,
  path: string,
  versioned = true,
) {
  const response = await fetch(`${connection.origin}/api/v1${path}`, {
    headers: connection.token
      ? { Authorization: `Bearer ${connection.token}` }
      : {},
    signal: AbortSignal.timeout(20000),
    cache: versioned ? "default" : "no-store",
  });
  if (!response.ok) {
    if (response.status === 404)
      throw new Error(
        "Diese Kartenversion ist nicht verfügbar. Bitte eine neue Runde starten.",
      );
    throw new Error(
      "Die Karte konnte nicht geladen werden. Bitte Verbindung und API-Token prüfen.",
    );
  }
  return response;
}
export async function loadMap(
  reference?: MapReference,
  connection = loadConnection(),
) {
  const identity = JSON.stringify(connection);
  if (identity !== connectionKey) {
    requests.clear();
    connectionKey = identity;
  }
  if (!reference) {
    const maps: MapReference[] = await (
      await fetchAsset(connection, "/maps", false)
    ).json();
    reference = maps.find((m) => m.id === "world");
    if (!reference) throw new Error("Weltkarte nicht verfügbar.");
  }
  const { id, version } = reference;
  const key = JSON.stringify([identity, id, version]);
  let request = requests.get(key);
  if (!request) {
    const path = `/maps/${encodeURIComponent(id)}/${encodeURIComponent(version)}`;
    request = Promise.all([
      fetchAsset(connection, path).then(
        (r) => r.json() as Promise<MapDefinition>,
      ),
      fetchAsset(connection, `${path}/svg`).then((r) => r.text()),
    ])
      .then(([definition, svg]) => {
        if (
          definition.id !== id ||
          definition.version !== version ||
          !Array.isArray(definition.features)
        )
          throw new Error("Die Kartendaten sind ungültig.");
        const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
        if (
          doc.querySelector("parsererror") ||
          doc.documentElement.localName !== "svg"
        )
          throw new Error("Die Kartendatei ist ungültig.");
        return { definition, svg };
      })
      .catch((error) => {
        if (requests.get(key) === request) requests.delete(key);
        throw error;
      });
    requests.set(key, request);
  }
  return request;
}

const geographyRequests = new Map<
  string,
  Promise<import("./types").GeoDataset>
>();
let geographyConnection = "";
export function loadGeography(
  reference: import("./types").GeoReference,
  connection = loadConnection(),
) {
  const identity = JSON.stringify(connection);
  if (identity !== geographyConnection) {
    geographyRequests.clear();
    geographyConnection = identity;
  }
  const key = JSON.stringify([identity, reference.id, reference.version]);
  let request = geographyRequests.get(key);
  if (!request) {
    request = fetchAsset(
      connection,
      `/geography/${encodeURIComponent(reference.id)}/${encodeURIComponent(reference.version)}`,
    )
      .then(
        (response) => response.json() as Promise<import("./types").GeoDataset>,
      )
      .then((data) => {
        if (
          data.type !== "FeatureCollection" ||
          !Array.isArray(data.features) ||
          !data.geography
        )
          throw new Error("Ungültige geografische Daten.");
        return data;
      })
      .catch((error) => {
        geographyRequests.delete(key);
        throw error;
      });
    geographyRequests.set(key, request);
  }
  return request;
}
