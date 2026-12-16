import { useEffect, useState } from "react";
import { loadGeography, loadMap } from "../map-assets";
import type { Country, Question } from "../types";

const populationNumber = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 2,
});

export default function AnswerFeedback({
  question,
  countries,
}: {
  question: Question;
  countries: Country[];
}) {
  const response = question.response;
  const selected = response?.selected;
  const typed = question.answer_style === "typed";
  const countryQuestion = ["country", "capital", "flag"].includes(
    question.task_type,
  );
  const option = question.options.find((item) => item.id === selected);
  const knownLabel = typed
    ? selected
    : countryQuestion
      ? countries.find((country) => country.code === selected)?.name
      : option
        ? question.task_type === "population"
          ? populationNumber.format(Number(option.label))
          : question.package?.format === "flags"
            ? "Flagge " + (question.options.indexOf(option) + 1)
            : option.label
        : question.point_features?.find((point) => point.id === selected)
            ?.label;
  const [resolved, setResolved] = useState<{ key: string; label?: string }>();
  const key = JSON.stringify([
    question.id,
    question.map,
    question.geo,
    selected,
  ]);

  useEffect(() => {
    if (!response || response.correct || knownLabel || countryQuestion) return;
    let disposed = false;
    const request = question.geo
      ? loadGeography(question.geo).then(
          (data) =>
            data.features.find((feature) => feature.id === selected)?.properties
              .name,
        )
      : question.map
        ? loadMap(question.map).then(
            (data) =>
              data.definition.features.find(
                (feature) => feature.id === selected,
              )?.label,
          )
        : Promise.resolve(undefined);
    request
      .then((label) => {
        if (!disposed) setResolved({ key, label });
      })
      .catch(() => {});
    return () => {
      disposed = true;
    };
  }, [
    response,
    knownLabel,
    countryQuestion,
    question.geo,
    question.map,
    selected,
    key,
  ]);

  if (!response) return null;
  const label =
    knownLabel || (resolved?.key === key ? resolved.label : undefined);
  return (
    <p
      className={`feedback ${response.correct ? "success" : "failure"}`}
      role="status"
      aria-atomic="true"
    >
      {response.correct
        ? `Richtig! Das ist ${response.answer_label}.`
        : `${label ? `Deine Antwort: ${label}.` : "Falsch."} Richtige Antwort: ${response.answer_label}.`}
    </p>
  );
}
