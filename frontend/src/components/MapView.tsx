import { useEffect, useRef, useState } from "react";
import { createMapZoom } from "./map-zoom.js";
import type { MapDefinition, MapReference, Feedback } from "../types";
import { loadMap } from "../map-assets";
import { loadConnection } from "../api";
import type { PointFeature, ResolvedLearningLayer, GeoDataset } from "../types";
import {
  projectPoint,
  nearestFeature,
  createPointMarker,
  resizeMapMarkers,
} from "./point-geometry";
import { syncLearningLayers, learningTarget } from "./learning-layers";
import {
  createGeographicFeature,
  nearestGeographic,
  sortGeographicFeatures,
} from "./geographic-geometry";

interface Props {
  reference?: MapReference;
  points?: PointFeature[];
  geography?: GeoDataset;
  learningLayers?: ResolvedLearningLayer[];
  enabledLayers?: string[];
  markerStyle?: "mountain" | "city";
  region?: string;
  onSelect: (code: string) => void;
  feedback?: Feedback | null;
  selected?: string;
}
export default function MapView({
  reference,
  points,
  geography,
  learningLayers,
  enabledLayers,
  markerStyle,
  region,
  onSelect,
  feedback,
  selected,
}: Props) {
  const { origin, token } = loadConnection();
  const pointSnapshot = points ? JSON.stringify(points) : "";
  const geoSnapshot = geography ? JSON.stringify(geography) : "";
  const referenceId = reference?.id,
    referenceVersion = reference?.version;
  const [definition, setDefinition] = useState<MapDefinition | null>(null);
  const host = useRef<HTMLDivElement>(null),
    plus = useRef<HTMLButtonElement>(null),
    minus = useRef<HTMLButtonElement>(null),
    reset = useRef<HTMLButtonElement>(null),
    percent = useRef<HTMLSpanElement>(null);
  const learning = useRef<{
    layers: ResolvedLearningLayer[];
    enabled: string[];
  } | null>(null);
  learning.current = learningLayers
    ? { layers: learningLayers, enabled: enabledLayers || [] }
    : null;
  const callback = useRef(onSelect);
  callback.current = onSelect;
  const zoom = useRef<ReturnType<typeof createMapZoom> | null>(null);
  const [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    const points: PointFeature[] | undefined = pointSnapshot
      ? JSON.parse(pointSnapshot)
      : undefined;
    const geography: GeoDataset | undefined = geoSnapshot
      ? JSON.parse(geoSnapshot)
      : undefined;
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
        setDefinition({ ...definition });
        if (points || geography) {
          svg
            .querySelectorAll("[data-feature-id], [data-country]")
            .forEach((node) => {
              for (const attribute of [
                "data-feature-id",
                "tabindex",
                "role",
                "aria-label",
              ])
                node.removeAttribute(attribute);
            });
          svg.querySelectorAll(".marker").forEach((node) => node.remove());
          for (const point of points || [])
            svg.append(createPointMarker(point, markerStyle));
        }
        if (geography) {
          svg.classList.add("has-geography");
          const group = document.createElementNS(
            "http://www.w3.org/2000/svg",
            "g",
          );
          group.classList.add("geographic-layer");
          // Larger regions first; configured priorities put smaller water regions on top.
          for (const feature of sortGeographicFeatures(geography.features))
            group.append(createGeographicFeature(feature, geography.geography));
          if (geography.geography.render_plane === "below_land")
            svg.insertBefore(group, svg.firstChild);
          else svg.append(group);
        }
        const features = geography
          ? geography.features.map((f) => ({
              id: f.id,
              label: f.properties.name,
              anchor: undefined,
            }))
          : points
            ? points.map((point) => ({
                id: point.id,
                label: point.label,
                anchor: projectPoint(point.longitude, point.latitude),
              }))
            : definition.features;
        const index = new Map(features.map((f) => [f.id, f]));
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
          if (learning.current) {
            const key = learningTarget(
              svg,
              event,
              learning.current.layers,
              learning.current.enabled,
            );
            if (key) callback.current(key);
            return;
          }
          let target = (event.target as Element).closest<SVGElement>(
            "[data-feature-id]",
          );
          if (
            target &&
            geography &&
            event instanceof MouseEvent &&
            event.detail > 0 &&
            (target.dataset.geometryKind !== "polygon" ||
              (event.target as Element).matches(".geometry-anchor .marker-hit"))
          )
            target = nearestGeographic(
              svg,
              svg.querySelector(".geographic-layer")!,
              event,
              target,
            );
          if (
            target &&
            event instanceof MouseEvent &&
            event.detail > 0 &&
            (points ||
              definition.selection === "river" ||
              (definition.selection === "anchor" &&
                (event.target as Element).matches(".lake-hit, .lake-dot")))
          ) {
            target = nearestFeature(
              svg,
              event.clientX,
              event.clientY,
              target,
              definition.selection === "river",
            );
          }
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
            resizeMapMarkers(svg, width);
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
  }, [
    referenceId,
    referenceVersion,
    origin,
    token,
    retry,
    pointSnapshot,
    geoSnapshot,
    markerStyle,
  ]);
  useEffect(() => {
    if (ready) {
      const viewport = region || reference?.viewport_id;
      if (viewport && definition?.viewports[viewport])
        zoom.current?.fit(definition.viewports[viewport]);
      else zoom.current?.reset();
    }
  }, [region, reference?.viewport_id, ready, definition]);
  useEffect(() => {
    const svg = host.current?.querySelector("svg");
    if (svg && ready && learningLayers)
      syncLearningLayers(svg, learningLayers, enabledLayers || []);
  }, [learningLayers, enabledLayers, ready, definition]);
  useEffect(() => {
    host.current
      ?.querySelectorAll<SVGElement>("[data-feature-id]")
      .forEach((node) => {
        const code = learningLayers
          ? node.dataset.learningKey
          : node.dataset.featureId;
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
  }, [feedback, selected, ready, definition, learningLayers, enabledLayers]);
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
