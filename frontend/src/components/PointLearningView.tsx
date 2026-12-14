import { useMemo, useState } from "react";
import type { PointItem } from "../types";
import MapView from "./MapView";
import { pointFeatures } from "./point-geometry";
import { ReadingLink } from "./ReadingLink";
import { useLearningScroll } from "../use-learning-scroll";
export default function PointLearningView({
  items,
  region,
}: {
  items: PointItem[];
  region: string;
}) {
  const [selected, setSelected] = useState("");
  const points = useMemo(() => pointFeatures(items), [items]);
  const item = items.find((item) => item.id === selected);
  const { root, revealInfo } = useLearningScroll(".panel", !!item);
  return (
    <div className="point-learning" ref={root}>
      <MapView
        points={points}
        region={region}
        selected={selected}
        onSelect={(key) => {
          setSelected(key);
          revealInfo();
        }}
      />
      {item && (
        <article className="panel" aria-live="polite">
          <h3>{item.name}</h3>
          <p>{item.description}</p>
          <p>
            {item.latitude}°, {item.longitude}°
          </p>
          <ReadingLink url={item.wikipedia_url} />
        </article>
      )}
      <div className="learn-list">
        {items.map((item) => (
          <article className="learn-item" key={item.id}>
            <div>
              <h3>{item.question || `Wo liegt ${item.name}?`}</h3>
              <p>{item.name}</p>
              <p>{item.description}</p>
              <button onClick={() => setSelected(item.id)}>
                Auf Karte anzeigen
              </button>
              <ReadingLink url={item.wikipedia_url} />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
