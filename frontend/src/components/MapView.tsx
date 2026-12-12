import { useEffect, useRef, useState } from "react";
import { createMapZoom } from "./map-zoom.js";
import type { MapDefinition, MapReference, Feedback } from "../types";
import { loadMap } from "../map-assets";
import { loadConnection } from "../api";

interface Props {
  reference?: MapReference;
  region?: string;
  onSelect: (code: string) => void;
  feedback?: Feedback | null;
  selected?: string;
}
export default function MapView({
  reference,
  region,
  onSelect,
  feedback,
  selected,
}: Props) {
  const { origin, token } = loadConnection();
  const referenceId = reference?.id,
    referenceVersion = reference?.version;
  const [definition, setDefinition] = useState<MapDefinition | null>(null);
  const host = useRef<HTMLDivElement>(null),
    plus = useRef<HTMLButtonElement>(null),
    minus = useRef<HTMLButtonElement>(null),
    reset = useRef<HTMLButtonElement>(null),
    percent = useRef<HTMLSpanElement>(null);
  const callback = useRef(onSelect);
  callback.current = onSelect;
  const zoom = useRef<ReturnType<typeof createMapZoom> | null>(null);
  const [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let disposed = false;
    const container = host.current!;
    const controller = new AbortController();
    setError("");
    setReady(false);
    loadMap(
      referenceId && referenceVersion
        ? { id: referenceId, version: referenceVersion }
        : undefined,
      { origin, token },
    )
      .then(({ definition, svg: text }) => {
        if (disposed) return;
        const doc = new DOMParser().parseFromString(text, "image/svg+xml");
        if (
          doc.querySelector("parsererror") ||
          doc.documentElement.localName !== "svg"
        )
          throw new Error("Die Kartendatei ist ungültig.");
        const svg = document.importNode(
          doc.documentElement,
          true,
        ) as unknown as SVGSVGElement;
        container.replaceChildren(svg);
        setDefinition(definition);
        const index = new Map(definition.features.map((f) => [f.id, f]));
        svg
          .querySelectorAll<SVGElement>("[data-feature-id]")
          .forEach((node) => {
            const feature = index.get(node.dataset.featureId!);
            if (!feature) return;
            node.classList.add("map-feature");
            node.setAttribute("role", "button");
            node.setAttribute("tabindex", "0");
            node.setAttribute("aria-label", feature.label);
            if (feature.anchor) {
              node.dataset.anchorX = `${feature.anchor[0]}`;
              node.dataset.anchorY = `${feature.anchor[1]}`;
            }
          });
        zoom.current = createMapZoom({
          svg,
          host: container,
          zoomIn: plus.current,
          zoomOut: minus.current,
          resetButton: reset.current,
          percentage: percent.current,
        });
        const activate = (event: Event) => {
          const target = (event.target as Element).closest<SVGElement>(
            "[data-feature-id]",
          );
          if (target && index.has(target.dataset.featureId!))
            callback.current(target.dataset.featureId!);
        };
        container.addEventListener("click", activate, {
          signal: controller.signal,
        });
        container.addEventListener(
          "keydown",
          (event) => {
            if (
              ["Enter", " "].includes(event.key) &&
              (event.target as Element).closest("[data-feature-id]")
            ) {
              event.preventDefault();
              activate(event);
            }
          },
          { signal: controller.signal },
        );
        svg.addEventListener(
          "viewchange",
          (event: Event) => {
            const width = (event as CustomEvent<{ width: number }>).detail
              .width;
            const unit = width / Math.max(svg.getBoundingClientRect().width, 1);
            svg
              .querySelectorAll(".marker-hit")
              .forEach((el) => el.setAttribute("r", `${12 * unit}`));
            svg
              .querySelectorAll(".marker-dot")
              .forEach((el) => el.setAttribute("r", `${3.5 * unit}`));
          },
          { signal: controller.signal },
        );
        setReady(true);
      })
      .catch((e) => {
        if (!disposed)
          setError(e instanceof Error ? e.message : "Karte nicht verfügbar.");
      });
    return () => {
      disposed = true;
      controller.abort();
      zoom.current?.destroy();
      zoom.current = null;
      container.replaceChildren();
    };
  }, [referenceId, referenceVersion, origin, token, retry]);
  useEffect(() => {
    if (ready) {
      const viewport = region || reference?.viewport_id;
      if (viewport && definition?.viewports[viewport])
        zoom.current?.fit(definition.viewports[viewport]);
      else zoom.current?.reset();
    }
  }, [region, reference?.viewport_id, ready, definition]);
  useEffect(() => {
    host.current
      ?.querySelectorAll<SVGElement>("[data-feature-id]")
      .forEach((node) => {
        const code = node.dataset.featureId;
        node.classList.toggle(
          "is-correct",
          !!feedback && code === feedback.expected,
        );
        node.classList.toggle(
          "is-wrong",
          !!feedback && !feedback.correct && code === feedback.selected,
        );
        node.classList.toggle("is-selected", !feedback && code === selected);
      });
  }, [feedback, selected, ready]);
  return (
    <section className="map-shell" aria-label={definition?.title || "Karte"}>
      <div className="map-toolbar">
        <span>{definition?.title || "Karte"}</span>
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
      {error && (
        <div role="alert" className="error">
          {error}{" "}
          <button onClick={() => setRetry((n) => n + 1)}>Erneut laden</button>
        </div>
      )}
      {!ready && !error && (
        <p className="map-loading" role="status">
          Die Anwendung lädt die Karte …
        </p>
      )}
      <div
        className="mapHost"
        ref={host}
        tabIndex={0}
        aria-label="Karte: mit Plus und Minus zoomen, mit Pfeiltasten verschieben"
      />
      <p className="map-hint">
        Tippe auf eine Fläche oder einen Punkt, um eine Auswahl zu treffen.
        Zoome mit zwei Fingern. Wenn die Karte vergrößert ist, ziehe sie zum
        Verschieben.
      </p>
    </section>
  );
}
