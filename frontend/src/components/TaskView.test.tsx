import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import TaskView, { type TaskProps } from "./TaskView";

const props = (): TaskProps => ({
  question: {
    id: "one",
    task_type: "multiple_choice",
    answer_style: "typed",
    prompt: "Hauptstadt?",
    options: [],
    response: null,
  },
  countries: [],
  region: "Welt",
  disabled: false,
  pending: null,
  onAnswer: vi.fn(),
  onExplore: vi.fn(),
});

describe("typed answers", () => {
  it.each(["button", "enter"])(
    "submits using %s and rejects whitespace",
    async (method) => {
      const p = props();
      render(<TaskView {...p} />);
      const user = userEvent.setup();
      const input = screen.getByLabelText("Deine Antwort");
      await user.type(input, "  ");
      expect(
        screen.getByRole("button", { name: "Antwort prüfen" }),
      ).toBeDisabled();
      await user.type(input, "Berlin");
      if (method === "enter") await user.keyboard("{Enter}");
      else
        await user.click(
          screen.getByRole("button", { name: "Antwort prüfen" }),
        );
      expect(p.onAnswer).toHaveBeenCalledWith("  Berlin");
      expect(input).toHaveAttribute("maxlength", "500");
    },
  );

  it("retains input while pending, permits retry, and locks after feedback", async () => {
    const p = props();
    const { rerender } = render(<TaskView {...p} />);
    await userEvent.type(screen.getByLabelText("Deine Antwort"), "Berln");
    rerender(<TaskView {...p} disabled pending="Berln" />);
    expect(screen.getByLabelText("Deine Antwort")).toBeDisabled();
    expect(screen.getByLabelText("Deine Antwort")).toHaveValue("Berln");
    rerender(<TaskView {...p} />);
    await userEvent.click(
      screen.getByRole("button", { name: "Antwort prüfen" }),
    );
    expect(p.onAnswer).toHaveBeenCalledWith("Berln");
    rerender(
      <TaskView
        {...p}
        question={{
          ...p.question,
          response: {
            selected: "Berln",
            expected: "Berlin",
            answer_label: "Berlin",
            correct: true,
          },
        }}
      />,
    );
    expect(screen.getByLabelText("Deine Antwort")).toBeDisabled();
  });

  it("resets for a new question and restores submitted answers on reload", () => {
    const p = props();
    const { rerender } = render(
      <TaskView
        key="one"
        {...p}
        question={{
          ...p.question,
          response: {
            selected: "Berlin",
            expected: "Berlin",
            answer_label: "Berlin",
            correct: true,
          },
        }}
      />,
    );
    expect(screen.getByLabelText("Deine Antwort")).toHaveValue("Berlin");
    rerender(
      <TaskView key="two" {...p} question={{ ...p.question, id: "two" }} />,
    );
    expect(screen.getByLabelText("Deine Antwort")).toHaveValue("");
  });
});
