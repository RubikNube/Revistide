import { useEffect, useState } from "react";
import { api, loadConnection } from "../api";
import { loadMap } from "../map-assets";
import type { MapDefinition, MapItem, MapReference } from "../types";
import MapView from "./MapView";
import { ReadingLink } from "./ReadingLink";

export default function MapLearningView({ items }: { items: MapItem[] }) {
  const [maps, setMaps] = useState<Record<string, MapDefinition>>({});
  const [opened, setOpened] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const { origin, token } = loadConnection();
  useEffect(() => {
    let disposed = false;
    setError("");
    setMaps({});
    setOpened(null);
    api<MapReference[]>("/maps")
      .then(async (catalog) => {
        const definitions = await Promise.all(
          [...new Set(items.map((item) => item.map_id))].map(async (id) => {
            const reference = catalog.find((map) => map.id === id);
            if (!reference) throw new Error("Karte nicht verfügbar.");
            return [
              id,
              (await loadMap(reference, { origin, token })).definition,
            ] as const;
          }),
        );
        if (!disposed) setMaps(Object.fromEntries(definitions));
      })
      .catch((e) => {
        if (!disposed)
          setError(e instanceof Error ? e.message : "Karte nicht verfügbar.");
      });
    return () => {
      disposed = true;
    };
  }, [items, origin, token, retry]);
  return (
    <div className="learn-list">
      {error && (
        <p role="alert" className="error">
          {error}{" "}
          <button onClick={() => setRetry((n) => n + 1)}>Erneut laden</button>
        </p>
      )}
      {items.map((item) => {
        const map = maps[item.map_id];
        return (
          <article className="learn-item" key={item.id}>
            <div>
              <h3>{item.question}</h3>
              <p>
                {map?.features.find((f) => f.id === item.answer_feature_id)
                  ?.label || "Kartendaten werden geladen …"}
              </p>
              <ReadingLink url={item.wikipedia_url} />
              <button
                disabled={!map}
                onClick={() => setOpened(opened === item.id ? null : item.id)}
              >
                {opened === item.id ? "Karte schließen" : "Auf Karte anzeigen"}
              </button>
              {map && opened === item.id && (
                <MapView
                  reference={{
                    id: map.id,
                    version: map.version,
                    viewport_id: item.viewport_id,
                  }}
                  selected={item.answer_feature_id}
                  onSelect={() => {}}
                />
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
