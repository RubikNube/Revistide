import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Editor from "./Editor";
import type { Collection } from "../types";
vi.mock("./MapView", () => ({
  default: () => <div>Kartenvorschau mit Punkten</div>,
}));

describe("location list editor", () => {
  it("creates a geographic list with named coordinates and optional details", async () => {
    const saved = vi.fn();
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({}));
    render(<Editor onSaved={saved} onCancel={vi.fn()} />);
    const user = userEvent.setup();
    await user.selectOptions(
      screen.getByLabelText("Listenart"),
      "point_location",
    );
    await user.type(
      screen.getByLabelText("Name der Liste"),
      "Sehenswürdigkeiten",
    );
    await user.type(
      screen.getByLabelText("Name", { exact: true }),
      "Eiffelturm",
    );
    fireEvent.change(screen.getByLabelText("Breitengrad"), {
      target: { value: "48.8584" },
    });
    fireEvent.change(screen.getByLabelText("Längengrad"), {
      target: { value: "2.2945" },
    });
    await user.selectOptions(
      screen.getByLabelText("Kontinent (optional)"),
      "Europa",
    );
    expect(screen.getByText("Kartenvorschau mit Punkten")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Liste speichern" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(body.task_type).toBe("point_location");
    expect(body.items[0]).toMatchObject({
      name: "Eiffelturm",
      latitude: 48.8584,
      longitude: 2.2945,
      continent: "Europa",
    });
    expect(body.items[0]).not.toHaveProperty("question");
  });
  it("retains stable IDs and input on a failed edit", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const collection: Collection = {
      id: "sights",
      title: "Orte",
      task_type: "point_location",
      builtin: false,
      quiz_ready: true,
      items: [{ id: "tower", name: "Turm", latitude: 40, longitude: -10 }],
    };
    render(
      <Editor collection={collection} onSaved={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(screen.queryByLabelText("Listenart")).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Liste speichern" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Backend nicht erreichbar",
    );
    expect(screen.getByLabelText("Breitengrad")).toHaveValue(40);
    expect(screen.getByLabelText("Name", { exact: true })).toHaveValue("Turm");
  });
});
