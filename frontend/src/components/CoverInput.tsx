import { useState } from "react";
import { resizeCover } from "../cover-images";
import CoverImage from "./CoverImage";
export default function CoverInput({
  value,
  onChange,
  disabled = false,
  onBusyChange,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <fieldset disabled={disabled || busy} className="cover-input">
      <legend>Titelbild (optional)</legend>
      <CoverImage key={value} src={value} />
      <label>
        Bild-URL (HTTPS)
        <input
          type="url"
          pattern="https://.*"
          value={value.startsWith("data:") ? "" : value}
          placeholder="https://…"
          onChange={(event) => {
            setError("");
            onChange(event.target.value);
          }}
        />
      </label>
      <label>
        Bild hochladen
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            onBusyChange?.(true);
            setError("");
            try {
              const image = await resizeCover(file);
              onChange(image);
            } catch (error) {
              setError(
                error instanceof Error
                  ? error.message
                  : "Bild konnte nicht gelesen werden.",
              );
            } finally {
              setBusy(false);
              onBusyChange?.(false);
            }
          }}
        />
      </label>
      <p className="muted">
        PNG, JPEG oder WebP, bis 10 MiB. Uploads werden automatisch auf
        höchstens 1024 Pixel verkleinert.
      </p>
      {busy && <p role="status">Bild wird verkleinert …</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {value && (
        <button
          type="button"
          onClick={() => {
            onChange("");
            setError("");
          }}
        >
          Titelbild entfernen
        </button>
      )}
    </fieldset>
  );
}
