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
