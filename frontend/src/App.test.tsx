import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import App, { ReadingLink } from "./App";
import type { Session } from "./types";
import type { TaskProps } from "./components/TaskView";
vi.mock("./components/WorldMap", () => ({
  default: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <button onClick={() => onSelect("a")}>Paris</button>
  ),
  regions: ["Welt", "Europa"],
}));
vi.mock("./components/MapView", () => ({
  default: ({ onSelect }: { onSelect: (id: string) => void }) => (
    <button onClick={() => onSelect("a")}>Paris</button>
  ),
}));
vi.mock("./components/GeographicTask", () => ({
  default: ({ onAnswer }: TaskProps) => (
    <button onClick={() => onAnswer("a")}>Paris</button>
  ),
}));
const collections = [
  {
    id: "countries",
    title: "Länder finden",
    builtin: true,
    task_type: "country",
    quiz_ready: true,
    items: [],
  },
  {
    id: "list",
    title: "Europa",
    builtin: false,
    task_type: "multiple_choice",
    quiz_ready: true,
    items: [
      { id: "fr", question: "Hauptstadt Frankreichs?", answer: "Paris" },
      { id: "de", question: "Hauptstadt Deutschlands?", answer: "Berlin" },
    ],
  },
];
const progress = {
  attempts: 0,
  correct: 0,
  covered: 0,
  available: 2,
  mistakes: 0,
  due: 0,
  scheduled: 0,
  available_reviews: 0,
  next_due_at: null,
  reviews: [],
  recent_attempts: 0,
  recent_correct: 0,
  server_time: 0,
};
const session = {
  id: "session",
  mode: "quiz",
  region: "Welt",
  cursor: 0,
  completed: false,
  questions: [
    {
      id: "question",
      task_type: "multiple_choice",
      prompt: "Hauptstadt Frankreichs?",
      options: [
        { id: "a", label: "Paris" },
        { id: "b", label: "Berlin" },
      ],
      response: null,
    },
  ],
};
function mockBackend(active: unknown = null) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const path = String(url).split("/api/v1")[1];
    if (path === "/collections") return Response.json(collections);
    if (path === "/progress") return Response.json(progress);
    if (path === "/sessions/active") return Response.json(active);
    return Response.json(session);
  });
}
describe("learning flow", () => {
  afterEach(() => vi.useRealTimers());

  it("shows the correct country after a wrong answer, supports exploration and closing, and restores it on reload", async () => {
    const active = {
      ...session,
      questions: [
        {
          ...session.questions[0],
          task_type: "capital",
          response: {
            selected: "a",
            expected: "b",
            correct: false,
            answer_label: "Deutschland (Berlin)",
            wikipedia_url: "https://de.wikipedia.org/wiki/Deutschland",
          },
        },
      ],
    };
    const countries = [
      { code: "a", name: "Frankreich", capitals: ["Paris"] },
      { code: "b", name: "Deutschland", capitals: ["Berlin"] },
    ].map((country) => ({
      ...country,
      continent: "Europa",
      flag: "flag.svg",
      areaKm2: 100,
      population: 1000,
      populationYear: 2019,
      fact: "Ein Land in Europa.",
      wikipedia_url: `https://de.wikipedia.org/wiki/${country.name}`,
    }));
    const fetcher = mockBackend(active);
    fetcher.mockImplementation(async (url) => {
      if (String(url).endsWith("/collections"))
        return Response.json([
          { ...collections[0], items: countries },
          collections[1],
        ]);
      if (String(url).endsWith("/progress")) return Response.json(progress);
      return Response.json(active);
    });
    const { unmount } = render(<App />);
    await screen.findByRole("heading", { name: "Deutschland" });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Deine Antwort: Frankreich. Richtige Antwort: Deutschland (Berlin).",
    );
    expect(screen.getAllByRole("link", { name: /Wikipedia/ })).toHaveLength(1);
    expect(
      document.querySelector(".quiz-header .feedback"),
    ).toBeInTheDocument();
    expect(
      document.querySelector(".quiz-task .feedback"),
    ).not.toBeInTheDocument();
    expect(document.querySelector(".country-info")).not.toHaveAttribute(
      "aria-live",
    );
    await userEvent.click(screen.getByRole("button", { name: "Paris" }));
    expect(
      screen.getByRole("heading", { name: "Frankreich" }),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Länderinformationen schließen" }),
    );
    expect(document.querySelector(".country-info")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Paris" }));
    expect(
      screen.getByRole("heading", { name: "Frankreich" }),
    ).toBeInTheDocument();
    unmount();
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "Deutschland" }),
    ).toBeInTheDocument();
  });

  const timerCases = (["quiz", "review"] as const).flatMap((mode) =>
    [
      "multiple_choice",
      "country",
      "capital",
      "flag",
      "map",
      "point_location",
      "geographic",
    ].map((task_type) => ({ mode, task_type })),
  );
  it.each(timerCases)(
    "advances a correct $task_type answer in $mode after 1.6 seconds and shows the final result",
    async ({ mode, task_type }) => {
      const question = {
        ...session.questions[0],
        task_type,
        map: { id: "world", version: "1" },
      };
      const active: Session = {
        ...session,
        mode,
        questions: [
          question,
          { ...question, id: "second", prompt: "Nächste Frage?" },
        ],
      };
      const fetcher = mockBackend(active);
      render(<App />);
      await screen.findByRole("heading", { name: "Hauptstadt Frankreichs?" });
      vi.useFakeTimers();
      let current = active;
      fetcher.mockImplementation(async (url) => {
        if (String(url).endsWith("/progress")) return Response.json(progress);
        if (String(url).endsWith("/answers")) {
          current = {
            ...current,
            questions: current.questions.map((q, i) =>
              i === current.cursor
                ? {
                    ...q,
                    response: {
                      selected: "a",
                      correct: true,
                      expected: "a",
                      answer_label: "Paris",
                    },
                  }
                : q,
            ),
          };
        } else if (String(url).endsWith("/next")) {
          current =
            current.cursor === 0
              ? { ...current, cursor: 1 }
              : { ...current, completed: true };
        }
        return Response.json(current);
      });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Paris/ }));
      });
      expect(screen.getByText("Richtig! Das ist Paris.")).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(1599));
      expect(
        screen.getByRole("heading", { name: "Hauptstadt Frankreichs?" }),
      ).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(
        screen.getByRole("heading", { name: "Nächste Frage?" }),
      ).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Paris/ }));
      });
      await act(() => vi.advanceTimersByTimeAsync(1600));
      expect(
        screen.getByRole("button", { name: "Neue Runde" }),
      ).toBeInTheDocument();
      expect(
        fetcher.mock.calls.filter(([url]) => String(url).endsWith("/next")),
      ).toHaveLength(2);
    },
  );

  it.each(["wrong", "navigate", "manual", "abandon", "unmount", "failure"])(
    "does not auto-advance again after %s",
    async (action) => {
      const fetcher = mockBackend({
        ...session,
        questions: [
          {
            ...session.questions[0],
            task_type: "country",
            response: {
              selected: "a",
              correct: action !== "wrong",
              expected: "a",
              answer_label: "Paris",
            },
          },
        ],
      });
      const { unmount } = render(<App />);
      await screen.findByRole("heading", { name: "Hauptstadt Frankreichs?" });
      // Re-rendering via navigation schedules the timer under the fake clock.
      await userEvent.click(screen.getByRole("button", { name: /Lernen/ }));
      vi.useFakeTimers();
      fireEvent.click(screen.getByRole("button", { name: "Quiz" }));
      if (action === "navigate")
        fireEvent.click(screen.getByRole("button", { name: /Lernen/ }));
      if (action === "unmount") unmount();
      if (action === "abandon")
        await act(async () => {
          fireEvent.click(
            screen.getByRole("button", { name: "Runde beenden" }),
          );
        });
      if (action === "manual")
        await act(async () => {
          fireEvent.click(
            screen.getByRole("button", { name: "Ergebnis ansehen" }),
          );
        });
      if (action === "failure") {
        fetcher.mockRejectedValue(new TypeError("network lost"));
        await act(() => vi.advanceTimersByTimeAsync(1600));
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Backend nicht erreichbar",
        );
      }
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(
        fetcher.mock.calls.filter(([url]) => String(url).endsWith("/next")),
      ).toHaveLength(action === "manual" || action === "failure" ? 1 : 0);
    },
  );

  it("shows list answers and Wikipedia links in learning mode", async () => {
    mockBackend();
    render(<App />);
    await screen.findByRole("combobox", { name: "Thema" });
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Thema" }),
      "list",
    );
    expect(screen.getByText("Paris")).toBeInTheDocument();
    expect(screen.getByText("Hauptstadt Frankreichs?")).toBeInTheDocument();
  });
  it("recovers the current question and retries the same answer after a connection error", async () => {
    const fetcher = mockBackend(session);
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: "Hauptstadt Frankreichs?" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Auf Wikipedia weiterlesen"),
    ).not.toBeInTheDocument();
    fetcher.mockImplementation(async (url, init) => {
      const path = String(url).split("/api/v1")[1];
      if (path === "/progress") return Response.json(progress);
      if (path?.endsWith("/answers")) {
        expect(JSON.parse(init?.body as string)).toEqual({
          question_id: "question",
          selected: "a",
        });
        throw new TypeError("network lost");
      }
      return Response.json(null);
    });
    await userEvent.click(screen.getByRole("button", { name: /Paris/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Backend nicht erreichbar",
    );
    expect(screen.getByRole("button", { name: /Paris/ })).toBeDisabled();
    fetcher.mockImplementation(async (url) =>
      String(url).endsWith("/progress")
        ? Response.json(progress)
        : Response.json({
            ...session,
            questions: [
              {
                ...session.questions[0],
                response: {
                  selected: "a",
                  correct: true,
                  expected: "a",
                  answer_label: "Paris",
                  wikipedia_url: "https://de.wikipedia.org/wiki/Paris",
                },
              },
            ],
          }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Antwort erneut speichern" }),
    );
    expect(
      await screen.findByText("Richtig! Das ist Paris."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Wikipedia/ })).toHaveAttribute(
      "href",
      "https://de.wikipedia.org/wiki/Paris",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Ergebnis ansehen" }),
      ).toBeEnabled(),
    );
  });
  it("does not render unsafe reading links", () => {
    const { rerender } = render(<ReadingLink url="javascript:alert(1)" />);
    expect(screen.queryByRole("link")).toBeNull();
    rerender(<ReadingLink url="https://de.wikipedia.org/wiki/Erde" />);
    expect(screen.getByRole("link")).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
  });
});

it("selects Welt topics and preserves the continent when switching out of marine mode", async () => {
  const fetcher = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (url) => {
      const path = String(url).split("/api/v1")[1];
      if (path === "/collections")
        return Response.json(
          collections.map((c) =>
            c.builtin
              ? {
                  ...c,
                  map_viewports: ["Europa"],
                  quiz_topics: [
                    { id: "country", label: "Länder finden", worldwide: false },
                    {
                      id: "marine",
                      label: "Ozeane & Meere finden",
                      worldwide: true,
                    },
                    { id: "flag", label: "Flaggenquiz", worldwide: false },
                  ],
                }
              : c,
          ),
        );
      if (path === "/progress") return Response.json(progress);
      if (path === "/sessions/active") return Response.json(null);
      return Response.json(session);
    });
  render(<App />);
  const user = userEvent.setup();
  await screen.findByLabelText("Thema");
  await user.click(screen.getByRole("button", { name: /^Quiz/ }));
  await user.selectOptions(screen.getByLabelText("Region"), "Europa");
  await user.selectOptions(screen.getByLabelText("Spielmodus"), "marine");
  expect(screen.queryByLabelText("Region")).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Spielmodus"), "flag");
  expect(screen.getByLabelText("Region")).toHaveValue("Europa");
  const count = screen.getByLabelText("Anzahl der Fragen");
  await user.clear(count);
  await user.type(count, "101");
  expect(screen.getByRole("button", { name: "Quiz starten" })).toBeDisabled();
  await user.clear(count);
  await user.type(count, "20");
  await user.click(screen.getByRole("button", { name: "Quiz starten" }));
  await screen.findByRole("heading", { name: "Hauptstadt Frankreichs?" });
  const start = fetcher.mock.calls.find(([, init]) => init?.method === "POST");
  expect(JSON.parse(start![1]!.body as string)).toMatchObject({
    topic: "flag",
    question_count: 20,
    region: "Europa",
    collection_id: "countries",
  });
});
