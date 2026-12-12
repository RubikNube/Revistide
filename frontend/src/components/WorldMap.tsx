import type { Country, Feedback, MapReference } from "../types";
import MapView from "./MapView";

// Adapter retains the country explorer while rendering through generic maps.
export default function WorldMap(props: {
  countries: Country[];
  region: string;
  reference?: MapReference;
  onSelect: (id: string) => void;
  feedback?: Feedback | null;
  selected?: string;
}) {
  return (
    <MapView
      reference={props.reference}
      region={props.region}
      onSelect={props.onSelect}
      feedback={props.feedback}
      selected={props.selected}
    />
  );
}
