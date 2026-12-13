import { useMemo, useState } from "react";
import type { Collection, GeoFeature, GeoDataset } from "../types";
import MapView from "./MapView";
import GeoDetails from "./GeoDetails";
import { ReadingLink } from "./ReadingLink";
import { defaultGeography, detailRows } from "./geographic-geometry";
export default function GeographicLearningView({
  collection,
  region,
}: {
  collection: Collection;
  region: string;
}) {
  const [selected, setSelected] = useState("");
  const data = useMemo<GeoDataset>(
    () => ({
      type: "FeatureCollection",
      features: collection.items as GeoFeature[],
      geography: collection.geography || defaultGeography(),
    }),
    [collection],
  );
  const feature = data.features.find((f) => f.id === selected);
  return (
    <div className="point-learning">
      <MapView
        geography={data}
        region={region}
        selected={selected}
        onSelect={setSelected}
      />
      {feature && (
        <article className="panel" aria-live="polite">
          <h3>{feature.properties.name}</h3>
          <p>{feature.properties.description}</p>
          <GeoDetails details={detailRows(feature, data.geography)} />
          <ReadingLink url={feature.properties.wikipedia_url} />
        </article>
      )}
      <div className="learn-list">
        {data.features.map((f) => (
          <article className="learn-item" key={f.id}>
            <div>
              <h3>{f.properties.name}</h3>
              <p>{f.properties.description}</p>
              <button onClick={() => setSelected(f.id)}>
                Auf Karte anzeigen
              </button>
              <ReadingLink url={f.properties.wikipedia_url} />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
