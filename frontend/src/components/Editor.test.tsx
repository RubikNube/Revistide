import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import Editor from "./Editor";
import type { Collection } from "../types";
const collection: Collection = {
  id: "list",
  title: "Europa",
  cover_image: "https://images.example.org/europa.webp",
  builtin: false,
  task_type: "multiple_choice",
  quiz_ready: true,
  items: [
    { id: "fr", question: "Hauptstadt Frankreichs?", answer: "Paris" },
    { id: "de", question: "Hauptstadt Deutschlands?", answer: "Berlin" },
  ],
};
describe("list editor", () => {
  it("keeps stable IDs and submits changed answers and optional links", async () => {
    const saved = vi.fn();
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}", { status: 200 }));
    render(
      <Editor collection={collection} onSaved={saved} onCancel={vi.fn()} />,
    );
    const user = userEvent.setup();
    const answers = screen.getAllByLabelText("Richtige Antwort");
    await user.clear(answers[1]);
    await user.type(answers[1], "Bonn");
    await user.click(screen.getByRole("button", { name: "Liste speichern" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    const body = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(body.cover_image).toBe(collection.cover_image);
    expect(body.answer_style).toBe("multiple_choice");
    expect(body.items[1]).toEqual({
      id: "de",
      question: "Hauptstadt Deutschlands?",
      answer: "Bonn",
    });
    expect(fetcher.mock.calls[0][1]?.method).toBe("PUT");
  });
  it("loads and saves the answer style without changing question data", async () => {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}"));
    const saved = vi.fn();
    render(
      <Editor
        collection={{ ...collection, answer_style: "typed" }}
        onSaved={saved}
        onCancel={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByLabelText("Antwortstil")).toHaveValue("typed");
    await user.selectOptions(
      screen.getByLabelText("Antwortstil"),
      "multiple_choice",
    );
    await user.click(screen.getByRole("button", { name: "Liste speichern" }));
    await waitFor(() => expect(saved).toHaveBeenCalledOnce());
    const body = JSON.parse(fetcher.mock.calls.at(-1)![1]!.body as string);
    expect(body.answer_style).toBe("multiple_choice");
    expect(body.items).toEqual(collection.items);
  });
  it("retains user input when saving fails", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const saved = vi.fn();
    render(
      <Editor collection={collection} onSaved={saved} onCancel={vi.fn()} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Liste speichern" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Backend nicht erreichbar",
    );
    expect(screen.getByDisplayValue("Paris")).toBeInTheDocument();
    expect(saved).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Liste speichern" }),
    ).toBeEnabled();
  });
});
