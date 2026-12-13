import { useMemo, useState } from "react";
import type { Collection, PointItem, PointCollectionInput } from "../types";
import { api } from "../api";
import CoverInput from "./CoverInput";
import MapView from "./MapView";
import { pointFeatures } from "./point-geometry";
export const continents = [
  "Afrika",
  "Asien",
  "Europa",
  "Nordamerika",
  "Südamerika",
  "Ozeanien",
];
type Draft = Omit<PointItem, "latitude" | "longitude"> & {
  latitude: string;
  longitude: string;
};
const newPoint = (): Draft => ({
  id: crypto.randomUUID(),
  name: "",
  latitude: "",
  longitude: "",
});
export default function PointEditor({
  collection,
  onSaved,
  onCancel,
}: {
  collection?: Collection;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(collection?.title || "");
  const [cover, setCover] = useState(collection?.cover_image || "");
  const [processing, setProcessing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [items, setItems] = useState<Draft[]>(
    collection
      ? (collection.items as PointItem[]).map((p) => ({
          ...p,
          latitude: `${p.latitude}`,
          longitude: `${p.longitude}`,
        }))
      : [newPoint()],
  );
  const [selected, setSelected] = useState("");
  const preview = useMemo(
    () =>
      pointFeatures(
        items
          .filter(
            (p) =>
              p.name.trim() &&
              p.latitude.trim() &&
              p.longitude.trim() &&
              Number.isFinite(Number(p.latitude)) &&
              Number.isFinite(Number(p.longitude)) &&
              Math.abs(Number(p.latitude)) <= 90 &&
              Math.abs(Number(p.longitude)) <= 180,
          )
          .map((p) => ({
            ...p,
            latitude: Number(p.latitude),
            longitude: Number(p.longitude),
          })),
      ),
    [items],
  );
  function update(index: number, patch: Partial<Draft>) {
    setItems(
      items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || processing) return;
    setBusy(true);
    setError("");
    const input: PointCollectionInput = {
      schema_version: 1,
      task_type: "point_location",
      title,
      cover_image: cover.trim() || undefined,
      items: items.map((p) => ({
        id: p.id,
        name: p.name.trim(),
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        question: p.question?.trim() || undefined,
        continent: p.continent || undefined,
        description: p.description?.trim() || undefined,
        wikipedia_url: p.wikipedia_url?.trim() || undefined,
      })),
    };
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
          placeholder="z. B. Sehenswürdigkeiten Europas"
        />
      </label>
      <CoverInput
        value={cover}
        onChange={setCover}
        disabled={busy || processing}
        onBusyChange={setProcessing}
      />
      <p>
        Trage Orte mit Breitengrad und Längengrad ein. Im Quiz wählst du den
        gesuchten Punkt auf der Karte.
      </p>
      {collection && (
        <p className="notice">
          Änderungen an Name, Frage oder Koordinaten setzen den Lernstand des
          Ortes zurück. Bisherige Antworten bleiben gespeichert.
        </p>
      )}
      <fieldset disabled={busy || processing} className="point-fields">
        {items.map((item, i) => (
          <fieldset className="item-editor" key={item.id}>
            <legend>Ort {i + 1}</legend>
            <label>
              Name
              <input
                required
                maxLength={500}
                value={item.name}
                onChange={(e) => update(i, { name: e.target.value })}
              />
            </label>
            <div className="coordinate-fields">
              <label>
                Breitengrad
                <input
                  type="number"
                  required
                  min={-90}
                  max={90}
                  step="any"
                  value={item.latitude}
                  onChange={(e) => update(i, { latitude: e.target.value })}
                  placeholder="z. B. 48.8584"
                />
              </label>
              <label>
                Längengrad
                <input
                  type="number"
                  required
                  min={-180}
                  max={180}
                  step="any"
                  value={item.longitude}
                  onChange={(e) => update(i, { longitude: e.target.value })}
                  placeholder="z. B. 2.2945"
                />
              </label>
            </div>
            <label>
              Frage (optional)
              <input
                maxLength={2000}
                value={item.question || ""}
                onChange={(e) => update(i, { question: e.target.value })}
                placeholder={
                  item.name ? `Wo liegt ${item.name}?` : "Wo liegt …?"
                }
              />
            </label>
            <label>
              Kontinent (optional)
              <select
                value={item.continent || ""}
                onChange={(e) => update(i, { continent: e.target.value })}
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
                value={item.description || ""}
                onChange={(e) => update(i, { description: e.target.value })}
              />
            </label>
            <label>
              Wikipedia-Link (optional)
              <input
                type="url"
                value={item.wikipedia_url || ""}
                onChange={(e) => update(i, { wikipedia_url: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="text-button danger"
              disabled={items.length === 1}
              onClick={() => setItems(items.filter((_, n) => n !== i))}
            >
              Ort entfernen
            </button>
          </fieldset>
        ))}
        <button type="button" onClick={() => setItems([...items, newPoint()])}>
          + Ort hinzufügen
        </button>
      </fieldset>
      {preview.length > 0 && (
        <div>
          <h3>Kartenvorschau</h3>
          <MapView
            points={preview}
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
