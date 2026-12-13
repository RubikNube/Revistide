import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MapView from "./MapView";
import { loadMap } from "../map-assets";
const zoom = { fit: vi.fn(), reset: vi.fn(), destroy: vi.fn() };
vi.mock("../map-assets", () => ({ loadMap: vi.fn() }));
vi.mock("./map-zoom.js", () => ({ createMapZoom: () => zoom }));
const reference = { id: "fixture", version: "v1", viewport_id: "detail" };
const definition = {
  ...reference,
  title: "Städte und Regionen",
  features: [
    { id: "region", label: "Region" },
    { id: "city", label: "Stadt", anchor: [50, 50] as [number, number] },
  ],
  viewports: { detail: { x: 0, y: 0, width: 60, height: 60 } },
};
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path data-feature-id="region"/><path data-feature-id="region"/><g class="marker" data-feature-id="city"><circle class="marker-dot"/></g></svg>';
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadMap).mockResolvedValue({ definition, svg });
});
describe("generic map interactions", () => {
  it("selects shapes and nested city markers, supports keyboard and highlights every part", async () => {
    const select = vi.fn();
    const { rerender } = render(
      <MapView reference={reference} onSelect={select} />,
    );
    const city = await screen.findByRole("button", { name: "Stadt" });
    fireEvent.click(city.querySelector("circle")!);
    fireEvent.keyDown(screen.getAllByRole("button", { name: "Region" })[0], {
      key: "Enter",
    });
    expect(select.mock.calls).toEqual([["city"], ["region"]]);
    await waitFor(() =>
      expect(zoom.fit).toHaveBeenCalledWith(definition.viewports.detail),
    );
    rerender(
      <MapView
        reference={reference}
        onSelect={select}
        feedback={{
          selected: "city",
          expected: "region",
          answer_label: "Region",
          correct: false,
        }}
      />,
    );
    for (const part of screen.getAllByRole("button", { name: "Region" }))
      expect(part).toHaveClass("is-correct");
    expect(city).toHaveClass("is-wrong");
  });
  it("shows a retry after failure", async () => {
    vi.mocked(loadMap).mockRejectedValueOnce(new Error("Laden fehlgeschlagen"));
    render(<MapView reference={reference} onSelect={() => {}} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Laden fehlgeschlagen",
    );
    fireEvent.click(screen.getByRole("button", { name: "Erneut laden" }));
    expect(await screen.findByRole("button", { name: "Stadt" })).toBeVisible();
  });
  it("ignores a stale response after changing the requested map", async () => {
    let resolve!: (value: {
      definition: typeof definition;
      svg: string;
    }) => void;
    vi.mocked(loadMap).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const { rerender } = render(
      <MapView reference={reference} onSelect={() => {}} />,
    );
    rerender(
      <MapView
        reference={{ id: "other", version: "v2" }}
        onSelect={() => {}}
      />,
    );
    await screen.findByRole("button", { name: "Stadt" });
    resolve({ definition: { ...definition, title: "Veraltete Karte" }, svg });
    await waitFor(() =>
      expect(screen.queryByText("Veraltete Karte")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Städte und Regionen")).toBeInTheDocument();
  });
});

it("uses dynamic points without making background countries selectable and restores snapshots", async () => {
  const select = vi.fn();
  const points = [
    {
      id: "sight-a",
      label: "Eiffelturm",
      latitude: 48.8584,
      longitude: 2.2945,
    },
    {
      id: "sight-b",
      label: "Anderer Ort",
      latitude: 48.8584,
      longitude: 2.2945,
    },
  ];
  const { rerender } = render(
    <MapView reference={reference} points={points} onSelect={select} />,
  );
  const point = await screen.findByRole("button", { name: "Eiffelturm" });
  expect(
    screen.queryByRole("button", { name: "Region" }),
  ).not.toBeInTheDocument();
  fireEvent.keyDown(point, { key: "Enter" });
  fireEvent.keyDown(screen.getByRole("button", { name: "Anderer Ort" }), {
    key: " ",
  });
  expect(select.mock.calls).toEqual([["sight-a"], ["sight-b"]]);
  rerender(
    <MapView
      reference={reference}
      points={points.map((point) => ({ ...point }))}
      onSelect={select}
      feedback={{
        selected: "sight-b",
        expected: "sight-a",
        answer_label: "Eiffelturm",
        correct: false,
      }}
    />,
  );
  expect(point).toHaveClass("is-correct");
  expect(screen.getByRole("button", { name: "Anderer Ort" })).toHaveClass(
    "is-wrong",
  );
});

it("toggles learning overlays without replacing the SVG, resetting zoom or mixing feature highlights", async () => {
  const { learningKey } = await import("./learning-layers");
  const layers: import("../types").ResolvedLearningLayer[] = [
    {
      id: "world:country",
      title: "Länder",
      builtin: true,
      kind: "country",
      selection: "shape",
      features: definition.features,
    },
    {
      id: "collection:a",
      title: "Sights",
      builtin: false,
      kind: "point_location",
      selection: "anchor",
      features: [{ id: "city", label: "Turm", latitude: 48, longitude: 2 }],
    },
  ];
  const select = vi.fn();
  const { rerender, container } = render(
    <MapView
      reference={reference}
      learningLayers={layers}
      enabledLayers={["world:country"]}
      onSelect={select}
    />,
  );
  await screen.findByRole("button", { name: "Stadt · Länder" });
  const svg = container.querySelector("svg")!;
  svg.setAttribute("viewBox", "20 20 50 50");
  const fits = zoom.fit.mock.calls.length;
  rerender(
    <MapView
      reference={reference}
      learningLayers={layers}
      enabledLayers={["world:country", "collection:a"]}
      onSelect={select}
    />,
  );
  const tower = await screen.findByRole("button", { name: "Turm · Sights" });
  fireEvent.keyDown(tower, { key: "Enter" });
  expect(select).toHaveBeenCalledWith(learningKey("collection:a", "city"));
  expect(container.querySelector("svg")).toBe(svg);
  expect(svg).toHaveAttribute("viewBox", "20 20 50 50");
  expect(zoom.fit.mock.calls).toHaveLength(fits);
  expect(zoom.destroy).not.toHaveBeenCalled();
  rerender(
    <MapView
      reference={reference}
      learningLayers={layers}
      enabledLayers={["world:country", "collection:a"]}
      selected={learningKey("collection:a", "city")}
      onSelect={select}
    />,
  );
  expect(tower).toHaveClass("is-selected");
  expect(
    screen.getByRole("button", { name: "Stadt · Länder" }),
  ).not.toHaveClass("is-selected");
});
