import { learningMarker, learningOffsets } from "./regional-markers";
import ImagePreview from "./ImagePreview";
import { useEffect, useRef, useState } from "react";
import { useLearningScroll } from "../use-learning-scroll";
import { ReadingLink } from "./ReadingLink";
import { api, loadConnection } from "../api";
import { loadPackage, type PackageDocument } from "../package-assets";
import type { Collection, PackageRef, Question } from "../types";
import type { TaskProps } from "./TaskView";
import { createMapZoom } from "./map-zoom.js";
import { geographicPath } from "./geographic-geometry";

const germanNumber = new Intl.NumberFormat("de-DE");
const riverColor = "#1379be";
const mountainColor = "#995e30";

function lineColor(id: string, index: number) {
  if (id === "river") return riverColor;
  if (id === "mountain") return mountainColor;
  return index % 2 ? mountainColor : riverColor;
}

async function binary(url: string, file?: File) {
  const { origin, token } = loadConnection();
  const r = await fetch(origin + "/api/v1/packages/" + url, {
    method: file ? "POST" : "GET",
    body: file,
    headers: token ? { Authorization: "Bearer " + token } : {},
  });
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.error ||
        "Paket konnte nicht geladen werden.",
    );
  return r;
}
function Picture({
  pack,
  name,
  alt,
  onReady,
  className = "pack-image",
}: {
  pack: PackageRef;
  name: string;
  alt: string;
  onReady?: () => void;
  className?: string;
}) {
  const [src, setSrc] = useState(""),
    [retry, setRetry] = useState(0),
    [failed, setFailed] = useState(false);
  const url =
    pack.id + "/" + pack.version + "/media/" + encodeURIComponent(name);
  useEffect(() => {
    let active = true,
      object = "";
    binary(url)
      .then((r) => r.blob())
      .then((b) => {
        if (active) {
          object = URL.createObjectURL(b);
          setSrc(object);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [url, retry]);
  if (failed)
    return (
      <span role="alert">
        Bild fehlt.{" "}
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            setSrc("");
            setRetry((n) => n + 1);
          }}
        >
          Bild erneut laden
        </button>
      </span>
    );
  return src ? (
    <ImagePreview
      className={className}
      alt={alt}
      src={src}
      onLoad={onReady}
      onError={() => setFailed(true)}
    />
  ) : (
    <span>Bild lädt …</span>
  );
}

function RegionalMap({
  doc,
  learning,
  active,
  select,
  correct,
  wrong,
  selected,
}: {
  doc: PackageDocument;
  learning: boolean;
  active: string[];
  select?: (id: string) => void;
  correct?: string;
  wrong?: string;
  selected?: string;
}) {
  const offsets = learning ? learningOffsets(doc, active) : undefined;
  const host = useRef<HTMLDivElement>(null),
    svg = useRef<SVGSVGElement>(null),
    plus = useRef<HTMLButtonElement>(null),
    minus = useRef<HTMLButtonElement>(null),
    reset = useRef<HTMLButtonElement>(null),
    percent = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const zoom = createMapZoom({
      svg: svg.current,
      host: host.current,
      zoomIn: plus.current,
      zoomOut: minus.current,
      resetButton: reset.current,
      percentage: percent.current,
    });
    return () => zoom.destroy();
  }, [doc]);
  return (
    <section className="map-shell">
      <div className="map-toolbar">
        <span>{doc.title}</span>
        <div>
          <button ref={minus} aria-label="Verkleinern">
            −
          </button>
          <span ref={percent}>100 %</span>
          <button ref={plus} aria-label="Vergrößern">
            +
          </button>
          <button ref={reset}>Zurücksetzen</button>
        </div>
      </div>
      <div className="mapHost" ref={host} tabIndex={0}>
        <svg ref={svg} aria-label={doc.title} viewBox={doc.bounds.join(" ")}>
          {doc.layers.map((l, i) => {
            const enabled = active.includes(l.id);
            if (i && !enabled) return null;
            const marker =
              learning && l.kind === "point" ? learningMarker(l.id) : undefined;
            const line = l.kind === "line";
            return (
              <g key={l.id}>
                {offsets &&
                  l.items.map((f) => {
                    const point = offsets.get(f.id);
                    return (
                      point && (
                        <line
                          key={f.id}
                          x1={f.shape?.x}
                          y1={f.shape?.y}
                          x2={point.x}
                          y2={point.y}
                          stroke="#263b48"
                          strokeWidth={2}
                          pointerEvents="none"
                        />
                      )
                    );
                  })}
                {l.items.map((f) => {
                  const offset = offsets?.get(f.id);
                  const x = offset?.x ?? f.shape?.x;
                  const y = offset?.y ?? f.shape?.y;
                  const clickable = enabled && !!select;
                  const isCorrect = f.id === correct;
                  const color = isCorrect
                    ? "#159454"
                    : f.id === wrong
                      ? "#d33c41"
                      : f.id === selected
                        ? "var(--map-selected)"
                        : !enabled
                          ? "#d6dfe3"
                          : (marker?.color ??
                            (line
                              ? lineColor(l.id, i)
                              : i
                                ? ["#3063bf", "#94409d", "#187c64"][i % 3]
                                : "var(--map-land)"));
                  const d = f.geometry
                    ? geographicPath(f.geometry)
                    : f.shape?.d;
                  return (
                    <g
                      key={f.id}
                      data-feature-id={f.id}
                      role={clickable ? "button" : undefined}
                      aria-label={clickable ? f.name : undefined}
                      tabIndex={clickable ? 0 : undefined}
                      className={clickable ? "pack-target" : undefined}
                      pointerEvents={clickable ? "auto" : "none"}
                      onClick={() => clickable && select(f.id)}
                      onKeyDown={(e) => {
                        if (clickable && ["Enter", " "].includes(e.key)) {
                          e.preventDefault();
                          select(f.id);
                        }
                      }}
                    >
                      {d ? (
                        <>
                          <path
                            d={d}
                            fillRule="evenodd"
                            strokeLinejoin="round"
                            fill={line ? "none" : color}
                            stroke={
                              line
                                ? color
                                : f.id === selected
                                  ? "var(--map-selected-stroke)"
                                  : "var(--map-stroke)"
                            }
                            strokeWidth={line ? 4 : 1}
                          />
                          {line && (
                            <path
                              d={d}
                              fill="none"
                              stroke="transparent"
                              strokeWidth={13}
                            />
                          )}
                        </>
                      ) : (
                        <>
                          {marker?.path ? (
                            <path
                              d={marker.path}
                              transform={`translate(${x} ${y}) scale(1.6)`}
                              fill={color}
                              stroke="white"
                              strokeWidth={0.75}
                            />
                          ) : (
                            <circle
                              cx={x}
                              cy={y}
                              r={isCorrect ? 10 : 6}
                              fill={color}
                              stroke="white"
                              strokeWidth={isCorrect ? 4 : 1}
                            />
                          )}
                          {isCorrect && (
                            <circle
                              cx={x}
                              cy={y}
                              r={15}
                              fill="none"
                              stroke="#00b85c"
                              strokeWidth={4}
                              pointerEvents="none"
                            />
                          )}
                          <circle cx={x} cy={y} r={11} fill="transparent" />
                        </>
                      )}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>
      {doc.map_credit && <small className="map-credit">{doc.map_credit}</small>}
    </section>
  );
}
export function PackageView({
  pack,
  question,
  select,
  pending,
}: {
  pack: PackageRef;
  question?: Question;
  select?: (id: string) => void;
  pending?: string | null;
}) {
  const [doc, setDoc] = useState<PackageDocument>(),
    [error, setError] = useState(false),
    [retry, setRetry] = useState(0),
    [enabled, setEnabled] = useState<string[]>(),
    [chosen, setChosen] = useState("");
  const { root, revealInfo } = useLearningScroll(".country-info", !!chosen);
  const [closed, setClosed] = useState(false);
  const { id, version } = pack;
  useEffect(() => {
    let alive = true;
    loadPackage({ id, version })
      .then((d) => {
        if (alive) setDoc(d);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => {
      alive = false;
    };
  }, [id, version, retry]);
  if (error)
    return (
      <button
        onClick={() => {
          setError(false);
          setRetry((n) => n + 1);
        }}
      >
        Karte erneut laden
      </button>
    );
  if (!doc) return <p role="status">Karte lädt …</p>;
  const q = question?.package,
    active = q ? [q.layer] : enabled || [doc.layers[0].id];
  const target = q?.target || chosen;
  const layer = doc.layers.find((l) => l.items.some((f) => f.id === target));
  const feature = layer?.items.find((f) => f.id === target);
  const showInfo = !q || (!!question?.response && !!feature && !closed);
  const answerMode = doc.modes.find(
    (m) => m.layer === layer?.id && m.format === "text",
  );
  return (
    <div ref={root}>
      {!q && (
        <fieldset className="pack-layers">
          <legend>Kartenebenen</legend>
          {doc.layers.map((l) => {
            const marker =
              l.kind === "point" ? learningMarker(l.id) : undefined;
            return (
              <label key={l.id}>
                <input
                  type="checkbox"
                  checked={active.includes(l.id)}
                  onChange={(e) => {
                    setChosen("");
                    setEnabled(
                      e.target.checked
                        ? [...active, l.id]
                        : active.filter((id) => id !== l.id),
                    );
                  }}
                />
                {marker && (
                  <svg
                    width="16"
                    height="16"
                    viewBox="-6 -6 12 12"
                    fill={marker.color}
                    aria-hidden="true"
                  >
                    {marker.path ? <path d={marker.path} /> : <circle r="4" />}
                  </svg>
                )}
                {l.label}
              </label>
            );
          })}
        </fieldset>
      )}
      <div className={showInfo ? "map-explorer" : undefined}>
        <RegionalMap
          doc={doc}
          learning={!q}
          active={active}
          select={
            q
              ? select
              : (id) => {
                  setChosen(id);
                  revealInfo();
                }
          }
          correct={question?.response ? q?.target : undefined}
          wrong={question?.response?.selected}
          selected={q ? q.target || pending || undefined : chosen}
        />
        {showInfo && (
          <aside
            className="country-info"
            aria-label="Informationen zur Kartenauswahl"
            aria-live="polite"
          >
            <article className="country-card" key={feature?.id}>
              {feature ? (
                <>
                  <button
                    className="country-close"
                    aria-label="Informationen schließen"
                    onClick={() => (q ? setClosed(true) : setChosen(""))}
                  >
                    ×
                  </button>
                  <div className="country-header">
                    {feature.image && (
                      <Picture
                        key={feature.image}
                        className="country-flag pack-image"
                        pack={pack}
                        name={feature.image}
                        alt={feature.name}
                      />
                    )}
                    <div className="country-identity">
                      <span className="eyebrow">{layer?.label}</span>
                      <h3>{feature.name}</h3>
                    </div>
                  </div>
                  {feature.answer && (
                    <dl className="country-details">
                      <dt>{answerMode?.label || "Antwort"}</dt>
                      <dd>{feature.answer}</dd>
                    </dl>
                  )}
                  {feature.length_km != null && (
                    <dl className="country-details">
                      <dt>Länge</dt>
                      <dd>{germanNumber.format(feature.length_km)} km</dd>
                    </dl>
                  )}
                  {feature.elevation_m != null && (
                    <dl className="country-details">
                      <dt>Höhe</dt>
                      <dd>{germanNumber.format(feature.elevation_m)} m</dd>
                    </dl>
                  )}
                  {feature.population && feature.population_year && (
                    <dl className="country-details">
                      <dt>
                        Einwohnerzahl
                        {feature.population_area &&
                          ` · ${feature.population_area}`}
                      </dt>
                      <dd>
                        {germanNumber.format(feature.population)} (
                        {feature.population_year})
                      </dd>
                    </dl>
                  )}
                  {feature.description && (
                    <p className="country-fact">{feature.description}</p>
                  )}
                  <ReadingLink url={feature.wikipedia_url} />
                </>
              ) : (
                <>
                  <span className="eyebrow">{doc.title}</span>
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
      {!q && doc.credits && (
        <details>
          <summary>Quellen und Bildnachweise</summary>
          <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {doc.credits}
          </pre>
        </details>
      )}
    </div>
  );
}
export function PackageTask({
  question,
  disabled,
  pending,
  onAnswer,
}: TaskProps) {
  const p = question.package!,
    r = question.response;
  const [loaded, setLoaded] = useState<string[]>([]);
  const flags = p.format === "flags",
    map = !question.options.length;
  const ready =
    (!p.image || loaded.includes(p.image)) &&
    (!flags || question.options.every((o) => loaded.includes(o.id)));
  function mark(id: string) {
    setLoaded((a) => (a.includes(id) ? a : [...a, id]));
  }
  const locked = disabled || !!r || !ready;
  return (
    <>
      {p.image && (
        <Picture
          pack={p}
          name={p.image}
          alt="Gesuchtes Motiv"
          onReady={() => mark(p.image!)}
        />
      )}
      {!map && (
        <div className="choices">
          {question.options.map((o, i) => (
            <div key={o.id}>
              {flags && (
                <Picture
                  pack={p}
                  name={o.label}
                  alt={"Flagge " + (i + 1)}
                  onReady={() => mark(o.id)}
                />
              )}
              <button
                style={{ width: "100%" }}
                className={
                  "choice " +
                  (r?.expected === o.id
                    ? "correct"
                    : r?.selected === o.id
                      ? "wrong"
                      : pending === o.id
                        ? "pending"
                        : "")
                }
                disabled={locked}
                onClick={() => onAnswer(o.id)}
              >
                {flags
                  ? "Flagge " + (i + 1)
                  : p.format === "population"
                    ? germanNumber.format(Number(o.label))
                    : o.label}
              </button>
            </div>
          ))}
        </div>
      )}
      {(map || p.highlight || r) && (
        <PackageView
          pack={p}
          question={question}
          pending={pending}
          select={map && !locked ? onAnswer : undefined}
        />
      )}
    </>
  );
}

export function PackageManager({
  collections,
  refresh,
}: {
  collections: Collection[];
  refresh: () => void;
}) {
  const [preview, setPreview] = useState<{ file: File; catalog: Collection }>(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel">
      <summary>Geografiepakete verwalten</summary>
      <fieldset disabled={busy}>
        <label>
          Geografiepaket (ZIP)
          <input
            type="file"
            accept=".zip"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              setPreview(undefined);
              if (file)
                void run(async () => {
                  const catalog = await (await binary("preview", file)).json();
                  setPreview({ file, catalog });
                });
            }}
          />
        </label>
        {preview && (
          <article>
            <h3>{preview.catalog.title}</h3>
            <p>
              {preview.catalog.quiz_topics?.map((m) => m.label).join(" · ")}
            </p>
            <button
              className="primary"
              onClick={() =>
                void run(async () => {
                  await binary("import", preview.file);
                  setPreview(undefined);
                  refresh();
                  setMessage("Paket importiert.");
                })
              }
            >
              Paket importieren
            </button>
          </article>
        )}
        {collections
          .filter((c) => c.package)
          .map((c) => (
            <p key={c.id}>
              <strong>{c.title}</strong>{" "}
              <button
                onClick={() =>
                  void run(async () => {
                    const blob = await (
                      await binary(c.id + "/" + c.package!.version + "/export")
                    ).blob();
                    const a = document.createElement("a");
                    a.href = URL.createObjectURL(blob);
                    a.download = c.id + ".zip";
                    a.click();
                    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
                  })
                }
              >
                ZIP exportieren
              </button>{" "}
              <button
                onClick={() =>
                  void run(async () => {
                    if (
                      !confirm(
                        c.title + (c.builtin ? " zurücksetzen?" : " löschen?"),
                      )
                    )
                      return;
                    await api(
                      "/packages/" + c.id + (c.builtin ? "/restore" : ""),
                      c.builtin ? "POST" : "DELETE",
                    );
                    refresh();
                    setMessage(
                      c.builtin
                        ? "Original wiederhergestellt."
                        : "Paket gelöscht.",
                    );
                  })
                }
              >
                {c.builtin ? "Original wiederherstellen" : "Löschen"}
              </button>
            </p>
          ))}
      </fieldset>
      <p role="status">{message}</p>
    </details>
  );
}
