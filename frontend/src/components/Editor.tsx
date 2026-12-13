import { useState } from "react";
import CoverInput from "./CoverInput";
import PointEditor from "./PointEditor";
import GeoEditor from "./GeoEditor";
import type { GeoDocument } from "../types";
import { api } from "../api";
import type { AnswerStyle, Collection, CollectionInput, Item } from "../types";
const newItem = (): Item => ({
  id: crypto.randomUUID(),
  question: "",
  answer: "",
});
function TextEditor({
  collection,
  onSaved,
  onCancel,
}: {
  collection?: Collection;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [cover, setCover] = useState(collection?.cover_image || "");
  const [processingCover, setProcessingCover] = useState(false);
  const [title, setTitle] = useState(collection?.title || "");
  const [answerStyle, setAnswerStyle] = useState<AnswerStyle>(
    collection?.answer_style || "multiple_choice",
  );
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
    if (busy || processingCover) return;
    setBusy(true);
    setError("");
    const input: CollectionInput = {
      schema_version: 1,
      task_type: "multiple_choice",
      answer_style: answerStyle,
      title,
      cover_image: cover.trim() || undefined,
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
      <CoverInput
        value={cover}
        onChange={setCover}
        disabled={busy || processingCover}
        onBusyChange={setProcessingCover}
      />
      <label>
        Antwortstil
        <select
          value={answerStyle}
          disabled={busy}
          onChange={(e) => setAnswerStyle(e.target.value as AnswerStyle)}
        >
          <option value="multiple_choice">Multiple Choice</option>
          <option value="typed">Antwort eingeben</option>
        </select>
      </label>
      <p className="muted">
        {answerStyle === "typed"
          ? "Du gibst die Antwort selbst ein. Groß- und Kleinschreibung, zusätzliche Leerzeichen und einzelne Tippfehler in längeren Antworten werden toleriert. Eine Frage genügt für ein Quiz."
          : "Die Anwendung wählt falsche Antwortoptionen aus den anderen Antworten dieser Liste. Für ein Quiz braucht die Liste mindestens zwei unterschiedliche Antworten."}
      </p>
      {collection && (
        <p className="notice">
          Wenn du eine Frage oder Antwort änderst, beginnt ihr Lernstand neu.
          Die bisherige Antwortstatistik bleibt erhalten. Die Anwendung beendet
          laufende Runden mit dieser Liste bei Inhaltsänderungen. Ein Wechsel
          des Antwortstils erhält deinen Lernstand und laufende Runden.
          Bestehende Wiederholungen behalten ihren ursprünglichen Stil.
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
        disabled={busy || processingCover}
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
        <button className="primary" disabled={busy || processingCover}>
          {busy ? "Die Anwendung speichert die Liste …" : "Liste speichern"}
        </button>
        <button
          type="button"
          disabled={busy || processingCover}
          onClick={onCancel}
        >
          Abbrechen
        </button>
      </div>
    </form>
  );
}

export default function Editor(props: {
  collection?: Collection;
  initialDocument?: GeoDocument;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState(
    props.initialDocument
      ? "geographic"
      : props.collection?.task_type || "multiple_choice",
  );
  return (
    <>
      {!props.collection && !props.initialDocument && (
        <label>
          Listenart
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value)}
          >
            <option value="multiple_choice">Textfragen</option>
            <option value="point_location">Orte auf der Karte</option>
            <option value="geographic">
              Geografische Liste (Punkte, Linien und Flächen)
            </option>
          </select>
        </label>
      )}
      {kind === "geographic" ? (
        <GeoEditor {...props} />
      ) : kind === "point_location" ? (
        <PointEditor {...props} />
      ) : (
        <TextEditor {...props} />
      )}
    </>
  );
}
