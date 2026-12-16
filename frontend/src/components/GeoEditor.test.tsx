import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import GeoEditor from "./GeoEditor";
import { defaultGeography } from "./geographic-geometry";
import type { Collection } from "../types";
vi.mock("./MapView", () => ({ default: () => <div>Kartenvorschau</div> }));
const collection: Collection = {
  id: "shapes",
  title: "Meine Formen",
  task_type: "geographic",
  builtin: false,
  editable: true,
  quiz_ready: true,
  geography: defaultGeography(),
  items: [
    {
      type: "Feature",
      id: "route",
      geometry: {
        type: "LineString",
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      },
      properties: { name: "Route", height: 100, source: "Eigene Daten" },
    },
  ],
};
describe("geographic editor", () => {
  it("preserves geometry and IDs while editing metadata, custom properties and display settings", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}));
    const saved = vi.fn();
    render(
      <GeoEditor collection={collection} onSaved={saved} onCancel={vi.fn()} />,
    );
    const user = userEvent.setup();
    await user.clear(screen.getByLabelText("Name", { exact: true }));
    await user.type(
      screen.getByLabelText("Name", { exact: true }),
      "Neue Route",
    );
    fireEvent.change(screen.getByLabelText("Weitere Eigenschaften (JSON)"), {
      target: { value: '{"height":150,"source":"Aktualisiert"}' },
    });
    await user.click(
      screen.getByRole("checkbox", {
        name: "Im gemischten Quiz für „Welt“ verwenden",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Liste speichern" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    const input = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(input.schema_version).toBe(2);
    expect(input.geography.include_in_mixed).toBe(true);
    expect(input.items[0].id).toBe("route");
    expect(input.items[0].geometry).toEqual(
      collection.items[0] && "geometry" in collection.items[0]
        ? collection.items[0].geometry
        : null,
    );
    expect(input.items[0].properties).toMatchObject({
      name: "Neue Route",
      height: 150,
      source: "Aktualisiert",
    });
  });
  it("retains malformed coordinate input and refuses to save it", async () => {
    const fetcher = vi.spyOn(globalThis, "fetch");
    render(
      <GeoEditor
        collection={collection}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText(/Koordinaten \(GeoJSON\)/), {
      target: { value: "[[0,0]," },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Liste speichern" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Eintrag 1");
    expect(screen.getByLabelText(/Koordinaten \(GeoJSON\)/)).toHaveValue(
      "[[0,0],",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
