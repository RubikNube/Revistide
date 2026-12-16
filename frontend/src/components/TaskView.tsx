import { PackageTask } from "./Packages";
import { useState, type ComponentType } from "react";
import type { Country, Question } from "../types";
import WorldMap from "./WorldMap";
import MapView from "./MapView";
import GeographicTask from "./GeographicTask";
const populationNumber = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 2,
});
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
            <span>
              {question.task_type === "population"
                ? populationNumber.format(Number(option.label))
                : option.label}
            </span>
            {state === "correct" && <span aria-label="Richtig">✓</span>}
            {state === "wrong" && <span aria-label="Falsch">×</span>}
          </button>
        );
      })}
    </div>
  );
}
function TypedAnswer({ question, disabled, onAnswer }: TaskProps) {
  const [value, setValue] = useState(question.response?.selected || "");
  const locked = disabled || !!question.response;
  return (
    <form
      className="typed-answer"
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked && value.trim()) onAnswer(value);
      }}
    >
      <label>
        Deine Antwort
        <input
          value={value}
          maxLength={500}
          required
          disabled={locked}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <button className="primary" disabled={locked || !value.trim()}>
        Antwort prüfen
      </button>
    </form>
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
function MapTask({ question, region, disabled, pending, onAnswer }: TaskProps) {
  if (!question.map)
    return (
      <p role="alert">Kartenreferenz fehlt. Bitte eine neue Runde starten.</p>
    );
  return (
    <MapView
      reference={question.map}
      region={
        question.task_type === "point_location" ||
        ["river", "marine", "lake"].includes(question.topic || "")
          ? region
          : undefined
      }
      points={question.point_features}
      markerStyle={
        question.topic === "mountain"
          ? "mountain"
          : question.topic === "city"
            ? "city"
            : undefined
      }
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
  package: PackageTask,
  country: CountryTask,
  map: MapTask,
  point_location: MapTask,
  geographic: GeographicTask,
  capital: CountryTask,
  flag: CountryTask,
  population: MultipleChoice,
};
export default function TaskView(props: TaskProps) {
  const View =
    props.question.task_type === "multiple_choice" &&
    props.question.answer_style === "typed"
      ? TypedAnswer
      : taskViews[props.question.task_type];
  return View ? (
    <View {...props} />
  ) : (
    <p role="alert">Diese Aufgabenart wird noch nicht unterstützt.</p>
  );
}
