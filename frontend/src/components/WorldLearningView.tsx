import { useEffect, useMemo, useRef, useState } from "react";
import type {
  Collection,
  Country,
  LearningLayer,
  MapReference,
  MapDefinition,
  ResolvedLearningLayer,
  GeoDataset,
} from "../types";
import { api, loadConnection } from "../api";
import { loadMap, loadGeography } from "../map-assets";
import GeoDetails from "./GeoDetails";
import { detailRows } from "./geographic-geometry";
import MapView from "./MapView";
import CountryInfo from "./CountryInfo";
import { ReadingLink } from "./ReadingLink";
import { COUNTRY_LAYER, layerColor, learningKey } from "./learning-layers";
import { useLearningScroll } from "../use-learning-scroll";

type Asset = {
  data?: { definition: MapDefinition; svg: string };
  geographic?: GeoDataset;
  error?: string;
};
const assetKey = (layer: LearningLayer, connection: string) =>
  JSON.stringify([
    connection,
    layer.geo?.id || layer.map?.id,
    layer.geo?.version || layer.map?.version,
  ]);
export default function WorldLearningView({
  countries,
  reference,
  region,
  collections,
  enabled,
  onEnabledChange,
}: {
  countries: Country[];
  reference?: MapReference;
  region: string;
  collections: Collection[];
  enabled: string[];
  onEnabledChange: (enabled: string[]) => void;
}) {
  const connection = loadConnection();
  const connectionId = JSON.stringify(connection);
  const [catalog, setCatalog] = useState<{
    connection: string;
    layers: LearningLayer[];
  } | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [catalogRetry, setCatalogRetry] = useState(0),
    [assetRetry, setAssetRetry] = useState(0);
  const [assets, setAssets] = useState<Record<string, Asset>>({});
  const assetState = useRef(assets);
  assetState.current = assets;
  const attemptedRetries = useRef<Record<string, number>>({});
  const [selected, setSelected] = useState("");
  const fallback = useMemo<LearningLayer[]>(
    () => [
      {
        id: COUNTRY_LAYER,
        title: "Länder",
        builtin: true,
        kind: "country",
        selection: "shape",
        map: reference,
        color: "#849d6b",
        features: countries.map((country) => ({
          id: country.code,
          label: country.name,
          country,
        })),
      },
    ],
    [countries, reference],
  );
  const layers =
    catalog?.connection === connectionId ? catalog.layers : fallback;
  useEffect(() => {
    let disposed = false;
    api<LearningLayer[]>("/learning/layers")
      .then((layers) => {
        if (
          !Array.isArray(layers) ||
          layers.some((l) => !Array.isArray(l.features))
        )
          throw new Error("Die Kartenebenen sind ungültig.");
        if (!disposed) {
          setCatalog({ connection: connectionId, layers });
          setCatalogError("");
        }
      })
      .catch((error) => {
        if (!disposed)
          setCatalogError(
            error instanceof Error
              ? error.message
              : "Kartenebenen konnten nicht geladen werden.",
          );
      });
    return () => {
      disposed = true;
    };
  }, [collections, connectionId, catalogRetry]);
  useEffect(() => {
    if (catalog?.connection !== connectionId) return;
    const valid = enabled.filter((id) =>
      layers.some((layer) => layer.id === id),
    );
    if (valid.length !== enabled.length) onEnabledChange(valid);
  }, [catalog, connectionId, enabled, layers, onEnabledChange]);
  useEffect(() => {
    let disposed = false;
    const connection = JSON.parse(connectionId) as ReturnType<
      typeof loadConnection
    >;
    void Promise.allSettled(
      layers
        .filter(
          (layer) =>
            ((layer.kind === "map" && layer.map) ||
              (layer.kind === "geographic" && layer.geo)) &&
            enabled.includes(layer.id),
        )
        .map(async (layer) => {
          const key = assetKey(layer, connectionId);
          const previousAsset = assetState.current[key];
          if (
            previousAsset?.data ||
            previousAsset?.geographic ||
            (previousAsset?.error &&
              attemptedRetries.current[key] === assetRetry)
          )
            return;
          attemptedRetries.current[key] = assetRetry;
          setAssets((previous) =>
            previous[key]?.data || previous[key]?.geographic
              ? previous
              : { ...previous, [key]: {} },
          );
          try {
            if (layer.kind === "geographic" && layer.geo) {
              const geographic = await loadGeography(layer.geo, connection);
              if (!disposed)
                setAssets((previous) =>
                  previous[key]?.geographic === geographic
                    ? previous
                    : { ...previous, [key]: { geographic } },
                );
              return;
            }
            const data = await loadMap(layer.map, connection);
            if (!disposed)
              setAssets((previous) =>
                previous[key]?.data === data
                  ? previous
                  : { ...previous, [key]: { data } },
              );
          } catch (error) {
            if (!disposed)
              setAssets((previous) => ({
                ...previous,
                [key]: {
                  error:
                    error instanceof Error
                      ? error.message
                      : "Ebene konnte nicht geladen werden.",
                },
              }));
          }
        }),
    );
    return () => {
      disposed = true;
    };
  }, [layers, enabled, connectionId, assetRetry]);
  const resolved = useMemo<ResolvedLearningLayer[]>(
    () =>
      layers.flatMap((layer) => {
        if (layer.kind === "geographic") {
          const data = assets[assetKey(layer, connectionId)]?.geographic;
          if (!data) return [];
          return [
            {
              ...layer,
              geography: data.geography,
              features: data.features.map((f) => ({
                id: f.id,
                label: f.properties.name,
                geometry: f.geometry,
                properties: f.properties,
                description: f.properties.description,
                wikipedia_url: f.properties.wikipedia_url,
                details: detailRows(f, data.geography),
                latitude:
                  f.geometry.type === "Point"
                    ? f.geometry.coordinates[1]
                    : undefined,
                longitude:
                  f.geometry.type === "Point"
                    ? f.geometry.coordinates[0]
                    : undefined,
              })),
            },
          ];
        }
        if (layer.kind !== "map") return [layer];
        const data = assets[assetKey(layer, connectionId)]?.data;
        if (!data) return [];
        const features = new Map(
          data.definition.features.map((f) => [f.id, f]),
        );
        return [
          {
            ...layer,
            svg: data.svg,
            features: layer.features.map((f) => ({
              ...f,
              anchor: features.get(f.id)?.anchor,
            })),
          },
        ];
      }),
    [layers, assets, connectionId],
  );
  const selection = useMemo(() => {
    for (const layer of resolved) {
      if (!enabled.includes(layer.id)) continue;
      const feature = layer.features.find(
        (f) => learningKey(layer.id, f.id) === selected,
      );
      if (feature) return { layer, feature };
    }
  }, [resolved, enabled, selected]);
  const { root, revealInfo } = useLearningScroll(".country-info", !!selection);
  useEffect(() => {
    setSelected("");
  }, [region]);
  useEffect(() => {
    if (selected && !selection) setSelected("");
  }, [selected, selection]);
  function toggle(id: string) {
    const next = enabled.includes(id)
      ? enabled.filter((key) => key !== id)
      : [...enabled, id];
    if (selection?.layer.id === id && !next.includes(id)) setSelected("");
    onEnabledChange(next);
  }
  return (
    <div className="world-learning" ref={root}>
      <section
        className="learning-layer-panel"
        aria-labelledby="learning-layer-heading"
      >
        <h2 id="learning-layer-heading">Kartenebenen</h2>
        <p>Blende mehrere Ebenen ein und wähle einen Ort auf der Karte.</p>
        {catalogError && (
          <p className="error" role="alert">
            {catalogError}{" "}
            <button onClick={() => setCatalogRetry((retry) => retry + 1)}>
              Kartenebenen erneut laden
            </button>
          </p>
        )}
        {[true, false].map((builtin) => (
          <fieldset className="learning-layer-options" key={`${builtin}`}>
            <legend>{builtin ? "Geografie" : "Eigene Ortslisten"}</legend>
            {!builtin && !layers.some((layer) => !layer.builtin) && (
              <p className="muted">
                Erstelle Ortslisten unter „Meine Listen“, um sie hier
                einzublenden.
              </p>
            )}
            {layers
              .filter((layer) => layer.builtin === builtin)
              .map((layer) => {
                const asset = assets[assetKey(layer, connectionId)];
                const loading =
                  ["map", "geographic"].includes(layer.kind) &&
                  enabled.includes(layer.id) &&
                  !asset?.data &&
                  !asset?.geographic &&
                  !asset?.error;
                return (
                  <div className="learning-layer-option" key={layer.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={enabled.includes(layer.id)}
                        onChange={() => toggle(layer.id)}
                      />
                      <span
                        className="layer-swatch"
                        style={{ backgroundColor: layerColor(layer) }}
                        aria-hidden="true"
                      />
                      <span>{layer.title}</span>
                      <span className="layer-count">
                        {layer.features.length}
                      </span>
                    </label>
                    {loading && (
                      <span className="muted" role="status">
                        {layer.title} wird geladen …
                      </span>
                    )}
                    {enabled.includes(layer.id) && asset?.error && (
                      <p className="error" role="alert">
                        {layer.title}: {asset.error}{" "}
                        <button
                          onClick={() => setAssetRetry((retry) => retry + 1)}
                        >
                          Erneut laden: {layer.title}
                        </button>
                      </p>
                    )}
                  </div>
                );
              })}
          </fieldset>
        ))}
      </section>
      <div className="map-explorer">
        <MapView
          reference={reference}
          region={region}
          learningLayers={resolved}
          enabledLayers={enabled}
          onSelect={(key) => {
            setSelected(key);
            revealInfo();
          }}
          selected={selected}
        />
        {selection?.feature.country ||
        (!selection && enabled.includes(COUNTRY_LAYER)) ? (
          <CountryInfo
            country={selection?.feature.country}
            onClose={() => setSelected("")}
          />
        ) : (
          <aside
            className="country-info"
            aria-label="Informationen zur Kartenauswahl"
            aria-live="polite"
          >
            <article className="country-card">
              {selection ? (
                <>
                  <button
                    className="country-close"
                    aria-label="Informationen schließen"
                    onClick={() => setSelected("")}
                  >
                    ×
                  </button>
                  <span className="eyebrow">{selection.layer.title}</span>
                  <h3>{selection.feature.label}</h3>
                  {selection.feature.description && (
                    <p>{selection.feature.description}</p>
                  )}
                  {selection.feature.latitude !== undefined &&
                    selection.feature.longitude !== undefined && (
                      <dl className="country-details">
                        <dt>Breitengrad</dt>
                        <dd>{selection.feature.latitude}°</dd>
                        <dt>Längengrad</dt>
                        <dd>{selection.feature.longitude}°</dd>
                      </dl>
                    )}
                  <GeoDetails details={selection.feature.details} />
                  <ReadingLink url={selection.feature.wikipedia_url} />
                </>
              ) : (
                <>
                  <span className="eyebrow">Die Welt entdecken</span>
                  <h3>Was möchtest du entdecken?</h3>
                  <p>
                    Aktiviere Kartenebenen und wähle eine Fläche, einen Fluss
                    oder einen Punkt.
                  </p>
                </>
              )}
            </article>
          </aside>
        )}
      </div>
    </div>
  );
}
