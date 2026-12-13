import { useEffect, useState } from "react";
import type { GeoDataset } from "../types";
import type { TaskProps } from "./TaskView";
import { loadGeography } from "../map-assets";
import { loadConnection } from "../api";
import MapView from "./MapView";
export default function GeographicTask({
  question,
  region,
  disabled,
  pending,
  onAnswer,
}: TaskProps) {
  const [data, setData] = useState<GeoDataset | null>(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const id = question.geo?.id,
    version = question.geo?.version,
    connection = JSON.stringify(loadConnection());
  useEffect(() => {
    let disposed = false;
    setData(null);
    setError("");
    if (!id || !version) {
      setError("Geografische Referenz fehlt.");
      return;
    }
    loadGeography({ id, version }, JSON.parse(connection))
      .then((data) => {
        if (!disposed) setData(data);
      })
      .catch((e) => {
        if (!disposed)
          setError(
            e instanceof Error ? e.message : "Geografische Daten fehlen.",
          );
      });
    return () => {
      disposed = true;
    };
  }, [id, version, connection, retry]);
  if (error)
    return (
      <p className="error" role="alert">
        {error}{" "}
        <button onClick={() => setRetry((r) => r + 1)}>Erneut laden</button>
      </p>
    );
  if (!data) return <p role="status">Geografische Daten werden geladen …</p>;
  return (
    <MapView
      reference={question.map}
      region={region}
      geography={data}
      feedback={question.response}
      selected={pending || undefined}
      onSelect={(id) => {
        if (!disabled && !question.response) onAnswer(id);
      }}
    />
  );
}
