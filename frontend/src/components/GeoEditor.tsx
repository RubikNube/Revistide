import { useMemo, useState } from "react";
import type {
  Collection,
  GeoDocument,
  GeoFeature,
  GeoSettings,
  GeoGeometry,
} from "../types";
import { api } from "../api";
import CoverInput from "./CoverInput";
import MapView from "./MapView";
import { defaultGeography } from "./geographic-geometry";
import { validGeometry, geometryTypes } from "./geo-validation";
import { continents } from "./PointEditor";
type Draft = {
  id: string;
  type: GeoGeometry["type"];
  coordinates: string;
  latitude: string;
  longitude: string;
  properties: GeoFeature["properties"];
  extra: string;
};
const standard = new Set([
  "name",
  "question",
  "description",
  "wikipedia_url",
  "region",
]);
function draft(f?: GeoFeature): Draft {
  return {
    id: f?.id || crypto.randomUUID(),
    type: f?.geometry.type || "Point",
    coordinates: JSON.stringify(f?.geometry.coordinates || [], null, 2),
    latitude:
      f?.geometry.type === "Point" ? `${f.geometry.coordinates[1]}` : "",
    longitude:
      f?.geometry.type === "Point" ? `${f.geometry.coordinates[0]}` : "",
    properties: f ? { ...f.properties } : { name: "" },
    extra: JSON.stringify(
      Object.fromEntries(
        Object.entries(f?.properties || {}).filter(
          ([key]) => !standard.has(key),
        ),
      ),
      null,
      2,
    ),
  };
}
function parseFeatures(items: Draft[], strict = false): GeoFeature[] {
  return items.flatMap((item, i) => {
    try {
      const geometry = {
        type: item.type,
        coordinates:
          item.type === "Point"
            ? [Number(item.longitude), Number(item.latitude)]
            : JSON.parse(item.coordinates),
      };
      if (
        !item.properties.name.trim() ||
        !validGeometry(geometry) ||
        (item.type === "Point" &&
          (!item.latitude.trim() || !item.longitude.trim()))
      )
        throw new Error("Name oder Koordinaten fehlen oder sind ungültig.");
      const extra = JSON.parse(item.extra || "{}");
      if (!extra || typeof extra !== "object" || Array.isArray(extra))
        throw new Error("Weitere Eigenschaften müssen ein JSON-Objekt sein.");
      const properties = { ...extra, ...item.properties };
      for (const key of ["question", "description", "wikipedia_url", "region"])
        if (!properties[key]) delete properties[key];
      return [{ type: "Feature" as const, id: item.id, geometry, properties }];
    } catch (e) {
      if (strict)
        throw new Error(
          `Eintrag ${i + 1}: ${e instanceof Error ? e.message : "Ungültiges GeoJSON."}`,
        );
      return [];
    }
  });
}

export default function GeoEditor({
  collection,
  initialDocument,
  onSaved,
  onCancel,
}: {
  collection?: Collection;
  initialDocument?: GeoDocument;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const initial = initialDocument || collection;
  const [title, setTitle] = useState(initial?.title || "");
  const [cover, setCover] = useState(initial?.cover_image || ""),
    [processing, setProcessing] = useState(false);
  const [settings, setSettings] = useState<GeoSettings>(
    initial?.geography || defaultGeography(),
  );
  const [items, setItems] = useState<Draft[]>(
    initial ? (initial.items as GeoFeature[]).map(draft) : [draft()],
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState("");
  function update(i: number, patch: Partial<Draft>) {
    setItems(items.map((item, n) => (n === i ? { ...item, ...patch } : item)));
  }
  function property(i: number, key: string, value: unknown) {
    const patch: Partial<Draft> = {
      properties: { ...items[i].properties, [key]: value },
    };
    if (!standard.has(key)) {
      try {
        patch.extra = JSON.stringify(
          { ...JSON.parse(items[i].extra || "{}"), [key]: value },
          null,
          2,
        );
      } catch {
        /* Invalid extra JSON remains visible until corrected. */
      }
    }
    update(i, patch);
  }
  function extra(i: number, value: string) {
    try {
      const parsed = JSON.parse(value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error();
      update(i, {
        extra: value,
        properties: {
          ...Object.fromEntries(
            Object.entries(items[i].properties).filter(([key]) =>
              standard.has(key),
            ),
          ),
          ...parsed,
        } as GeoFeature["properties"],
      });
    } catch {
      update(i, { extra: value });
    }
  }
  function style(patch: Partial<GeoSettings["style"]>) {
    setSettings({ ...settings, style: { ...settings.style, ...patch } });
  }
  // Preview only complete features; server validation remains authoritative on save.
  const preview = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: parseFeatures(items),
      geography: settings,
    }),
    [items, settings],
  );
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || processing) return;
    setError("");
    let input: GeoDocument;
    try {
      input = {
        schema_version: 2,
        task_type: "geographic",
        title,
        cover_image: cover.trim() || undefined,
        geography: settings,
        items: parseFeatures(items, true),
      };
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ungültige Koordinaten.");
      return;
    }
    setBusy(true);
    try {
      await api(
        collection ? `/collections/${collection.id}` : "/collections",
        collection ? "PUT" : "POST",
        input,
      );
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="editor" onSubmit={save}>
      <label>
        Name der Liste
        <input
          required
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <CoverInput
        value={cover}
        onChange={setCover}
        disabled={busy || processing}
        onBusyChange={setProcessing}
      />
      {collection && (
        <p className="notice">
          Namen, Fragen und Geometrie bestimmen den Lerninhalt. Änderungen
          setzen nur den Lernstand der betroffenen Einträge zurück. Beschreibung
          und Darstellung erhalten ihn.
        </p>
      )}
      <fieldset disabled={busy || processing}>
        <legend>Darstellung und Quiz</legend>
        <div className="geo-settings">
          <label>
            Farbe
            <input
              type="color"
              value={settings.style.color}
              onChange={(e) => style({ color: e.target.value })}
            />
          </label>
          <label>
            Punktsymbol
            <select
              value={settings.style.point_symbol}
              onChange={(e) =>
                style({
                  point_symbol: e.target
                    .value as GeoSettings["style"]["point_symbol"],
                })
              }
            >
              <option value="circle">Kreis</option>
              <option value="triangle">Dreieck</option>
              <option value="square">Quadrat</option>
              <option value="diamond">Raute</option>
            </select>
          </label>
          <label>
            Linienbreite
            <input
              type="number"
              min={1}
              max={12}
              step={0.5}
              value={settings.style.line_width}
              onChange={(e) => style({ line_width: Number(e.target.value) })}
            />
          </label>
          <label>
            Flächendeckkraft
            <input
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={settings.style.fill_opacity}
              onChange={(e) => style({ fill_opacity: Number(e.target.value) })}
            />
          </label>
          <label>
            Position
            <select
              value={settings.render_plane}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  render_plane: e.target.value as GeoSettings["render_plane"],
                })
              }
            >
              <option value="above_land">Über dem Land</option>
              <option value="below_land">Unter dem Land (Meeresflächen)</option>
            </select>
          </label>
          <label>
            Ebenenreihenfolge
            <input
              type="number"
              min={-1000}
              max={1000}
              value={settings.order}
              onChange={(e) =>
                setSettings({ ...settings, order: Number(e.target.value) })
              }
            />
          </label>
        </div>
        <label className="check-label">
          <input
            type="checkbox"
            checked={settings.include_in_mixed}
            onChange={(e) =>
              setSettings({ ...settings, include_in_mixed: e.target.checked })
            }
          />
          Im gemischten Quiz für „Welt“ verwenden
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={settings.worldwide}
            onChange={(e) =>
              setSettings({ ...settings, worldwide: e.target.checked })
            }
          />
          Nur weltweit spielen
        </label>
      </fieldset>
      <fieldset disabled={busy || processing}>
        <legend>Beschreibende Felder</legend>
        {settings.fields.map((field, i) => (
          <div className="geo-field-row" key={i}>
            <label>
              Schlüssel
              <input
                required
                value={field.key}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    fields: settings.fields.map((f, n) =>
                      n === i ? { ...f, key: e.target.value } : f,
                    ),
                  })
                }
              />
            </label>
            <label>
              Beschriftung
              <input
                required
                value={field.label}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    fields: settings.fields.map((f, n) =>
                      n === i ? { ...f, label: e.target.value } : f,
                    ),
                  })
                }
              />
            </label>
            <label>
              Einheit
              <input
                value={field.unit || ""}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    fields: settings.fields.map((f, n) =>
                      n === i ? { ...f, unit: e.target.value } : f,
                    ),
                  })
                }
              />
            </label>
            <button
              type="button"
              onClick={() =>
                setSettings({
                  ...settings,
                  fields: settings.fields.filter((_, n) => n !== i),
                })
              }
            >
              Feld entfernen
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setSettings({
              ...settings,
              fields: [...settings.fields, { key: "", label: "" }],
            })
          }
        >
          + Feld hinzufügen
        </button>
      </fieldset>
      <fieldset className="point-fields" disabled={busy || processing}>
        {items.map((item, i) => (
          <fieldset className="item-editor" key={item.id}>
            <legend>Eintrag {i + 1}</legend>
            <label>
              Name
              <input
                required
                maxLength={500}
                value={item.properties.name}
                onChange={(e) => property(i, "name", e.target.value)}
              />
            </label>
            <label>
              Geometrie
              <select
                value={item.type}
                onChange={(e) =>
                  update(i, { type: e.target.value as GeoGeometry["type"] })
                }
              >
                {geometryTypes.map((type) => (
                  <option key={type}>{type}</option>
                ))}
              </select>
            </label>
            {item.type === "Point" ? (
              <div className="coordinate-fields">
                <label>
                  Breitengrad
                  <input
                    required
                    type="number"
                    min={-90}
                    max={90}
                    step="any"
                    value={item.latitude}
                    onChange={(e) => update(i, { latitude: e.target.value })}
                  />
                </label>
                <label>
                  Längengrad
                  <input
                    required
                    type="number"
                    min={-180}
                    max={180}
                    step="any"
                    value={item.longitude}
                    onChange={(e) => update(i, { longitude: e.target.value })}
                  />
                </label>
              </div>
            ) : (
              <label>
                Koordinaten (GeoJSON)
                <textarea
                  required
                  className="geo-json"
                  value={item.coordinates}
                  onChange={(e) => update(i, { coordinates: e.target.value })}
                />
                <span className="muted">
                  Koordinatenliste im GeoJSON-Format: [Längengrad, Breitengrad].
                  Polygonringe müssen geschlossen sein.
                </span>
              </label>
            )}
            <label>
              Frage (optional)
              <input
                maxLength={2000}
                value={item.properties.question || ""}
                placeholder={`Wo liegt ${item.properties.name || "…"}?`}
                onChange={(e) => property(i, "question", e.target.value)}
              />
            </label>
            <label>
              Kontinent (optional)
              <select
                value={item.properties.region || ""}
                onChange={(e) => property(i, "region", e.target.value)}
              >
                <option value="">Keine Zuordnung</option>
                {continents.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Beschreibung (optional)
              <textarea
                maxLength={2000}
                value={item.properties.description || ""}
                onChange={(e) => property(i, "description", e.target.value)}
              />
            </label>
            <label>
              Wikipedia-Link (optional)
              <input
                type="url"
                value={item.properties.wikipedia_url || ""}
                onChange={(e) => property(i, "wikipedia_url", e.target.value)}
              />
            </label>
            {settings.fields
              .filter((f) => f.key)
              .map((field) => (
                <label key={field.key}>
                  {field.label || field.key}
                  {field.unit ? ` (${field.unit})` : ""}
                  <input
                    value={
                      typeof item.properties[field.key] === "object"
                        ? JSON.stringify(item.properties[field.key])
                        : String(item.properties[field.key] ?? "")
                    }
                    onChange={(e) =>
                      property(
                        i,
                        field.key,
                        typeof item.properties[field.key] === "number" &&
                          e.target.value !== ""
                          ? Number(e.target.value)
                          : e.target.value,
                      )
                    }
                  />
                </label>
              ))}
            <label>
              Weitere Eigenschaften (JSON)
              <textarea
                className="geo-json"
                value={item.extra}
                onChange={(e) => extra(i, e.target.value)}
              />
            </label>
            <button
              type="button"
              className="text-button danger"
              onClick={() => setItems(items.filter((_, n) => n !== i))}
            >
              Eintrag entfernen
            </button>
          </fieldset>
        ))}
        <button type="button" onClick={() => setItems([...items, draft()])}>
          + Eintrag hinzufügen
        </button>
      </fieldset>
      {preview.features.length > 0 && (
        <div>
          <h3>Kartenvorschau</h3>
          <MapView
            geography={preview}
            selected={selected}
            onSelect={setSelected}
          />
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="primary" disabled={busy || processing}>
          {busy ? "Liste wird gespeichert …" : "Liste speichern"}
        </button>
        <button type="button" disabled={busy || processing} onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
