import { useEffect, useState } from "react";
import { loadGeography, loadMap } from "../map-assets";
import { loadPackage } from "../package-assets";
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
  const packageMap =
    question.options.length === 0 ? question.package : undefined;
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
        ? question.task_type === "population" ||
          question.package?.format === "population"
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
    packageMap,
    selected,
  ]);

  useEffect(() => {
    if (!response || response.correct || knownLabel || countryQuestion) return;
    let request: Promise<string | undefined>;
    if (packageMap) {
      request = loadPackage(packageMap).then(
        (data) =>
          data.layers
            .find((layer) => layer.id === packageMap.layer)
            ?.items.find((feature) => feature.id === selected)?.name,
      );
    } else if (question.geo) {
      request = loadGeography(question.geo).then(
        (data) =>
          data.features.find((feature) => feature.id === selected)?.properties
            .name,
      );
    } else if (question.map) {
      request = loadMap(question.map).then(
        (data) =>
          data.definition.features.find((feature) => feature.id === selected)
            ?.label,
      );
    } else {
      return;
    }
    let disposed = false;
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
    packageMap,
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
