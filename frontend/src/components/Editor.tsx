import { useState } from "react";
import { api } from "../api";
import type { Collection, CollectionInput, Item } from "../types";
const newItem = (): Item => ({
  id: crypto.randomUUID(),
  question: "",
  answer: "",
});
export default function Editor({
  collection,
  onSaved,
  onCancel,
}: {
  collection?: Collection;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(collection?.title || "");
  const [items, setItems] = useState<Item[]>(
    collection ? (collection.items as Item[]) : [newItem(), newItem()],
  );
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  function update(index: number, patch: Partial<Item>) {
    setItems(
      items.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const input: CollectionInput = {
      schema_version: 1,
      task_type: "multiple_choice",
      title,
      items: items.map((item) => ({
        ...item,
        wikipedia_url: item.wikipedia_url?.trim() || undefined,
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
          placeholder="z. B. Hauptstädte Europas"
        />
      </label>
      <p className="muted">
        Die Anwendung wählt falsche Antwortoptionen aus den anderen Antworten
        dieser Liste. Für ein Quiz braucht die Liste mindestens zwei
        unterschiedliche Antworten.
      </p>
      {collection && (
        <p className="notice">
          Wenn du eine Frage oder Antwort änderst, beginnt ihr Lernstand neu.
          Die bisherige Antwortstatistik bleibt erhalten. Die Anwendung beendet
          laufende Runden mit dieser Liste.
        </p>
      )}
      {items.map((item, i) => (
        <fieldset className="item-editor" key={item.id}>
          <legend>Frage {i + 1}</legend>
          <label>
            Frage
            <textarea
              required
              maxLength={2000}
              value={item.question}
              onChange={(e) => update(i, { question: e.target.value })}
              placeholder="Was ist die Hauptstadt von Frankreich?"
            />
          </label>
          <label>
            Richtige Antwort
            <input
              required
              maxLength={500}
              value={item.answer}
              onChange={(e) => update(i, { answer: e.target.value })}
              placeholder="Paris"
            />
          </label>
          <label>
            Wikipedia-Link <span className="muted">(optional)</span>
            <input
              type="url"
              value={item.wikipedia_url || ""}
              onChange={(e) => update(i, { wikipedia_url: e.target.value })}
              placeholder="https://de.wikipedia.org/wiki/Paris"
            />
          </label>
          <button
            type="button"
            className="text-button danger"
            disabled={items.length === 1 || busy}
            onClick={() => setItems(items.filter((_, n) => n !== i))}
          >
            Frage entfernen
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        disabled={busy}
        onClick={() => setItems([...items, newItem()])}
      >
        + Frage hinzufügen
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="primary" disabled={busy}>
          {busy ? "Die Anwendung speichert die Liste …" : "Liste speichern"}
        </button>
        <button type="button" disabled={busy} onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
