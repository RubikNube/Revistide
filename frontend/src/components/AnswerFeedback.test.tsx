import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AnswerFeedback from "./AnswerFeedback";
import { loadGeography, loadMap } from "../map-assets";
import type { Country, Question } from "../types";

vi.mock("../map-assets", () => ({
  loadMap: vi.fn(),
  loadGeography: vi.fn(),
}));

const question: Question = {
  id: "question",
  task_type: "multiple_choice",
  prompt: "Hauptstadt?",
  options: [{ id: "wrong", label: "Berlin" }],
  response: {
    selected: "wrong",
    expected: "right",
    answer_label: "Paris",
    correct: false,
  },
};

describe("compact answer feedback", () => {
  it.each([
    { task_type: "multiple_choice", label: "Berlin" },
    {
      task_type: "multiple_choice",
      answer_style: "typed" as const,
      label: "wrong",
    },
    {
      task_type: "population",
      options: [{ id: "wrong", label: "25000000" }],
      label: "25.000.000",
    },
    {
      task_type: "point_location",
      options: [],
      point_features: [
        { id: "wrong", label: "Berlin", latitude: 0, longitude: 0 },
      ],
      label: "Berlin",
    },
  ])(
    "uses the submitted $task_type answer's readable label",
    ({ label, ...props }) => {
      render(
        <AnswerFeedback question={{ ...question, ...props }} countries={[]} />,
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        `Deine Antwort: ${label}. Richtige Antwort: Paris.`,
      );
    },
  );

  it("uses country names for capital questions and retains the expected capital", () => {
    render(
      <AnswerFeedback
        question={{
          ...question,
          task_type: "capital",
          response: {
            ...question.response!,
            answer_label: "Frankreich (Paris)",
          },
        }}
        countries={[{ code: "wrong", name: "Deutschland" } as Country]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Deine Antwort: Deutschland. Richtige Antwort: Frankreich (Paris).",
    );
  });

  it.each(["map", "geographic"])(
    "resolves %s labels from versioned metadata",
    async (task_type) => {
      vi.mocked(loadMap).mockResolvedValue({
        definition: { features: [{ id: "wrong", label: "Berlin" }] },
      } as Awaited<ReturnType<typeof loadMap>>);
      vi.mocked(loadGeography).mockResolvedValue({
        features: [{ id: "wrong", properties: { name: "Berlin" } }],
      } as Awaited<ReturnType<typeof loadGeography>>);
      render(
        <AnswerFeedback
          question={{
            ...question,
            task_type,
            options: [],
            ...(task_type === "map"
              ? { map: { id: "world", version: "1" } }
              : { geo: { id: "cities", version: "1" } }),
          }}
          countries={[]}
        />,
      );
      expect(
        await screen.findByText(
          "Deine Antwort: Berlin. Richtige Antwort: Paris.",
        ),
      ).toBeInTheDocument();
    },
  );

  it("keeps the correct answer visible when metadata fails without exposing IDs", async () => {
    vi.mocked(loadMap).mockRejectedValue(new Error("unavailable"));
    await act(async () => {
      render(
        <AnswerFeedback
          question={{
            ...question,
            task_type: "map",
            options: [],
            map: { id: "world", version: "1" },
          }}
          countries={[]}
        />,
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Falsch. Richtige Antwort: Paris.",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("wrong");
  });

  it("shows one short success message without descriptions or links", () => {
    render(
      <AnswerFeedback
        question={{
          ...question,
          response: {
            ...question.response!,
            correct: true,
            description: "A long explanation",
            wikipedia_url: "https://de.wikipedia.org/wiki/Paris",
          },
        }}
        countries={[]}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Richtig! Das ist Paris.",
    );
    expect(screen.queryByText("A long explanation")).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
