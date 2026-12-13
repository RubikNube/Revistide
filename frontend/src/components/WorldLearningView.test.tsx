import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import WorldLearningView from "./WorldLearningView";
import { loadMap } from "../map-assets";
import type { Collection, LearningLayer } from "../types";
vi.mock("../map-assets", () => ({ loadMap: vi.fn() }));
vi.mock("./MapView", () => ({
  default: ({ onSelect }: { onSelect: (key: string) => void }) => (
    <button onClick={() => onSelect('["collection:sights","de"]')}>
      Eigenen Turm erkunden
    </button>
  ),
}));
const layers: LearningLayer[] = [
  {
    id: "world:country",
    title: "Länder",
    builtin: true,
    kind: "country",
    selection: "shape",
    features: [],
  },
  {
    id: "world:river",
    title: "Flüsse",
    builtin: true,
    kind: "map",
    selection: "river",
    map: { id: "world-river", version: "v1" },
    features: [{ id: "nil", label: "Nil", description: "Länge: 6650 km" }],
  },
  {
    id: "collection:sights",
    title: "Meine Sehenswürdigkeiten",
    builtin: false,
    kind: "point_location",
    selection: "anchor",
    features: [
      {
        id: "de",
        label: "Eigener Turm",
        latitude: 48,
        longitude: 2,
        description: "Meine Beschreibung",
        wikipedia_url: "https://de.wikipedia.org/wiki/Turm",
      },
    ],
  },
];
const collections: Collection[] = [];
function Harness({ revision = collections }: { revision?: Collection[] }) {
  const [enabled, setEnabled] = useState(["world:country"]);
  return (
    <WorldLearningView
      countries={[]}
      region="Welt"
      collections={revision}
      enabled={enabled}
      onEnabledChange={setEnabled}
    />
  );
}
describe("learning layer controls", () => {
  it("loads geometry lazily, isolates layer errors and retries without blocking custom points", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(layers));
    vi.mocked(loadMap)
      .mockRejectedValueOnce(new Error("Flusskarte fehlt"))
      .mockResolvedValue({
        definition: {
          id: "world-river",
          version: "v1",
          title: "Flüsse",
          features: [],
          viewports: {},
        },
        svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      });
    render(<Harness />);
    const user = userEvent.setup();
    const river = await screen.findByRole("checkbox", { name: /Flüsse/ });
    expect(loadMap).not.toHaveBeenCalled();
    await user.click(river);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Flusskarte fehlt",
    );
    await user.click(
      screen.getByRole("checkbox", { name: /Meine Sehenswürdigkeiten/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Eigenen Turm erkunden" }),
    );
    expect(screen.getByRole("heading", { name: "Eigener Turm" })).toBeVisible();
    expect(screen.getByText("Meine Beschreibung")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Erneut laden: Flüsse" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("heading", { name: "Eigener Turm" })).toBeVisible();
    await user.click(
      screen.getByRole("checkbox", { name: /Meine Sehenswürdigkeiten/ }),
    );
    expect(
      screen.queryByRole("heading", { name: "Eigener Turm" }),
    ).not.toBeInTheDocument();
    expect(
      fetcher.mock.calls.every(([, options]) => options?.method === "GET"),
    ).toBe(true);
  });
  it("refreshes custom list metadata and clears deleted selections", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json(layers));
    const { rerender } = render(<Harness />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("checkbox", { name: /Meine Sehenswürdigkeiten/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Eigenen Turm erkunden" }),
    );
    fetcher.mockResolvedValue(
      Response.json(
        layers.map((l) =>
          l.builtin
            ? l
            : {
                ...l,
                title: "Neue Liste",
                features: l.features.map((f) => ({
                  ...f,
                  description: "Aktualisiert",
                })),
              },
        ),
      ),
    );
    rerender(<Harness revision={[{} as Collection]} />);
    expect(await screen.findByText("Aktualisiert")).toBeVisible();
    expect(screen.getByRole("checkbox", { name: /Neue Liste/ })).toBeChecked();
    fetcher.mockResolvedValue(Response.json(layers.filter((l) => l.builtin)));
    rerender(<Harness revision={[{} as Collection, {} as Collection]} />);
    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: /Neue Liste/ }),
      ).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("heading", { name: "Eigener Turm" }),
    ).not.toBeInTheDocument();
  });
});
