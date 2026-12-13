import { useState } from "react";
import type { Collection, GeoDocument } from "../types";
import { api, download } from "../api";
export default function GeoCollectionTools({
  collection,
  onUpdated,
}: {
  collection: Collection;
  onUpdated: () => void;
}) {
  const [baseline, setBaseline] = useState<{
    version: string;
    document: GeoDocument;
    changes: { added: number; changed: number; removed: number };
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function preview() {
    setBusy(true);
    setError("");
    try {
      setBaseline(await api(`/collections/${collection.id}/baseline`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Original nicht verfügbar.");
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    setBusy(true);
    setError("");
    try {
      await api(`/collections/${collection.id}/restore`, "POST");
      setBaseline(null);
      onUpdated();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Wiederherstellen fehlgeschlagen.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        onClick={() =>
          download(`${collection.title}.geojson`, {
            type: "FeatureCollection",
            features: collection.items,
          })
        }
      >
        GeoJSON exportieren
      </button>
      {collection.origin && (
        <button disabled={busy} onClick={() => void preview()}>
          Original wiederherstellen
        </button>
      )}
      {baseline && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Original wiederherstellen"
          className="notice"
        >
          <h3>Gebündeltes Original wiederherstellen?</h3>
          <p>
            {baseline.changes.added} Einträge hinzufügen ·{" "}
            {baseline.changes.changed} Einträge ändern ·{" "}
            {baseline.changes.removed} Einträge entfernen.
          </p>
          <p>
            Titel, Darstellung und Quizeinstellungen werden ebenfalls
            zurückgesetzt. Nur betroffene Lernstände beginnen neu; bisherige
            Antworten bleiben gespeichert.
          </p>
          <p className="muted">
            Originalversion: {baseline.version.slice(0, 12)}
          </p>
          <div className="actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void restore()}
            >
              Jetzt wiederherstellen
            </button>
            <button disabled={busy} onClick={() => setBaseline(null)}>
              Abbrechen
            </button>
          </div>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
export function ArchivedGeography({ onUpdated }: { onUpdated: () => void }) {
  const [lists, setLists] = useState<{ id: string; title: string }[] | null>(
      null,
    ),
    [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    setError("");
    try {
      setLists(await api("/collections/archived"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Archiv nicht verfügbar.");
    } finally {
      setBusy(false);
    }
  }
  async function activate(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/collections/${id}/unarchive`, "POST");
      setLists((previous) => previous?.filter((c) => c.id !== id) || []);
      onUpdated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Aktivieren fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <button disabled={busy} onClick={() => void load()}>
        Archivierte geografische Listen anzeigen
      </button>
      {lists && (
        <>
          <h2>Archivierte Listen</h2>
          {!lists.length && <p>Keine archivierten Listen.</p>}
          {lists.map((c) => (
            <div className="actions" key={c.id}>
              <span>{c.title}</span>
              <button disabled={busy} onClick={() => void activate(c.id)}>
                Aktivieren: {c.title}
              </button>
            </div>
          ))}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
