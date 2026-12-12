import type { ComponentType } from "react";
import type { Country, Question } from "../types";
import WorldMap from "./WorldMap";
import MapView from "./MapView";
export interface TaskProps {
  question: Question;
  countries: Country[];
  region: string;
  disabled: boolean;
  pending: string | null;
  onAnswer: (id: string) => void;
  onExplore: (id: string) => void;
}
function MultipleChoice({ question, disabled, pending, onAnswer }: TaskProps) {
  return (
    <div className="choices">
      {question.options.map((option, i) => {
        const response = question.response;
        const state =
          (response &&
            (option.id === response.expected
              ? "correct"
              : option.id === response.selected
                ? "wrong"
                : "")) ||
          (!response && pending === option.id ? "pending" : "");
        return (
          <button
            key={option.id}
            className={`choice ${state}`}
            disabled={disabled || !!response}
            onClick={() => onAnswer(option.id)}
          >
            <span className="choice-letter">{String.fromCharCode(65 + i)}</span>
            <span>{option.label}</span>
            {state === "correct" && <span aria-label="Richtig">✓</span>}
            {state === "wrong" && <span aria-label="Falsch">×</span>}
          </button>
        );
      })}
    </div>
  );
}
function CountryTask({
  question,
  countries,
  region,
  disabled,
  onAnswer,
  onExplore,
}: TaskProps) {
  return (
    <WorldMap
      reference={question.map}
      countries={countries}
      region={region}
      feedback={question.response}
      onSelect={(code) => {
        if (question.response) onExplore(code);
        else if (!disabled) onAnswer(code);
      }}
    />
  );
}
function MapTask({ question, disabled, pending, onAnswer }: TaskProps) {
  if (!question.map)
    return (
      <p role="alert">Kartenreferenz fehlt. Bitte eine neue Runde starten.</p>
    );
  return (
    <MapView
      reference={question.map}
      feedback={question.response}
      selected={pending || undefined}
      onSelect={(id) => {
        if (!disabled && !question.response) onAnswer(id);
      }}
    />
  );
}
// Register new interactions here; review/session logic stays shared.
export const taskViews: Record<string, ComponentType<TaskProps>> = {
  multiple_choice: MultipleChoice,
  country: CountryTask,
  map: MapTask,
};
export default function TaskView(props: TaskProps) {
  const View = taskViews[props.question.task_type];
  return View ? (
    <View {...props} />
  ) : (
    <p role="alert">Diese Aufgabenart wird noch nicht unterstützt.</p>
  );
}
