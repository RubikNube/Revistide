import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import CoverDialog from "./CoverDialog";
import type { Collection } from "../types";
const collection: Collection = {
  id: "map-list",
  title: "Karten",
  builtin: false,
  task_type: "map",
  quiz_ready: true,
  items: [],
  cover_image: "https://images.example.org/old.png",
};
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (
    this: HTMLDialogElement,
  ) {
    this.open = true;
  });
});
it("keeps changes local when cancelled", async () => {
  const close = vi.fn(),
    saved = vi.fn();
  const fetcher = vi.spyOn(globalThis, "fetch");
  render(
    <CoverDialog collection={collection} onSaved={saved} onClose={close} />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Titelbild entfernen" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
  expect(close).toHaveBeenCalledOnce();
  expect(saved).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});
it("retains the selection after failed saves and uses only the cover endpoint", async () => {
  const saved = vi.fn();
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Speichern fehlgeschlagen." }), {
        status: 500,
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ ...collection, cover_image: null })),
    );
  render(
    <CoverDialog collection={collection} onSaved={saved} onClose={vi.fn()} />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Titelbild entfernen" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Speichern fehlgeschlagen",
  );
  expect(saved).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(fetcher.mock.calls[0][0]).toBe("/api/v1/collections/map-list/cover");
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({
    cover_image: null,
  });
});
