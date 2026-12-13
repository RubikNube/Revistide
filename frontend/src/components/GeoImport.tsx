import { useMemo, useState } from "react";
import type { GeoDocument, GeoFeature, GeoGeometry } from "../types";
import { defaultGeography } from "./geographic-geometry";
type RawFeature = {
  type?: string;
  id?: string | number;
  geometry: GeoGeometry;
  properties: Record<string, unknown> | null;
};
export default function GeoImport({
  data,
  onMapped,
  onCancel,
}: {
  data: unknown;
  onMapped: (document: GeoDocument) => void;
  onCancel: () => void;
}) {
  const features = (data as { features?: RawFeature[] }).features;
  const valid = Array.isArray(features);
  const keys = useMemo(
    () => [
      ...new Set(
        (features || []).flatMap((f) => Object.keys(f.properties || {})),
      ),
    ],
    [features],
  );
  const [title, setTitle] = useState("Geografische Liste"),
    [mapping, setMapping] = useState<Record<string, string>>({
      name: keys.includes("name") ? "name" : "",
      description: keys.includes("description") ? "description" : "",
      wikipedia_url: keys.includes("wikipedia_url") ? "wikipedia_url" : "",
      region: keys.includes("region") ? "region" : "",
    });
  const [error, setError] = useState("");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (!valid || (features.length > 0 && !mapping.name))
        throw new Error("Bitte ein Namensfeld auswählen.");
      const items: GeoFeature[] = features.map((f) => {
        const p = { ...(f.properties || {}) };
        for (const [target, source] of Object.entries(mapping))
          if (source) p[target] = p[source];
        if (typeof p.name !== "string" || !p.name.trim())
          throw new Error("Alle Features benötigen einen Namen.");
        return {
          type: "Feature",
          id: f.id === undefined ? crypto.randomUUID() : String(f.id),
          geometry: f.geometry,
          properties: p as GeoFeature["properties"],
        };
      });
      onMapped({
        schema_version: 2,
        task_type: "geographic",
        title,
        geography: defaultGeography(),
        items,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ungültiges GeoJSON.");
    }
  }
  return (
    <form className="panel editor" onSubmit={submit}>
      <h2>GeoJSON-Import prüfen</h2>
      <p>
        {features?.length || 0} Features. Ordne die Eigenschaften zu und prüfe
        anschließend die Kartenvorschau.
      </p>
      <label>
        Name der Liste
        <input
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      {Object.entries({
        name: "Namensfeld",
        description: "Beschreibungsfeld",
        wikipedia_url: "Wikipedia-Feld",
        region: "Regionsfeld",
      }).map(([target, label]) => (
        <label key={target}>
          {label}
          <select
            required={target === "name" && (features?.length || 0) > 0}
            value={mapping[target]}
            onChange={(e) =>
              setMapping({ ...mapping, [target]: e.target.value })
            }
          >
            <option value="">
              {target === "name" ? "Bitte auswählen" : "Nicht zuordnen"}
            </option>
            {keys.map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
        </label>
      ))}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="primary">Zur Kartenvorschau</button>
        <button type="button" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
