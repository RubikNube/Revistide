import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { Collection } from "../types";
import CoverInput from "./CoverInput";
export default function CoverDialog({
  collection,
  onSaved,
  onClose,
}: {
  collection: Collection;
  onSaved: (collection: Collection) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(collection.cover_image || "");
  const [busy, setBusy] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="cover-dialog"
      aria-labelledby="cover-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy && !processing) onClose();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || processing) return;
          setBusy(true);
          setError("");
          try {
            onSaved(
              await api<Collection>(
                `/collections/${collection.id}/cover`,
                "PUT",
                { cover_image: value.trim() || null },
              ),
            );
          } catch (error) {
            setError(
              error instanceof Error
                ? error.message
                : "Speichern fehlgeschlagen.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 id="cover-title">Titelbild für „{collection.title}“</h2>
        <CoverInput
          value={value}
          onChange={setValue}
          disabled={busy}
          onBusyChange={setProcessing}
        />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={busy || processing}>
            Speichern
          </button>
          <button type="button" disabled={busy || processing} onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </dialog>
  );
}
