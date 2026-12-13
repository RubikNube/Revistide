import type { Detail } from "../types";
import { detailText } from "./geographic-geometry";
export default function GeoDetails({ details }: { details?: Detail[] }) {
  return details?.length ? (
    <dl className="country-details">
      {details.map((row, index) => (
        <div className="detail-row" key={`${row.label}-${index}`}>
          <dt>{row.label}</dt>
          <dd>
            {detailText(row.value)}
            {row.unit ? ` ${row.unit}` : ""}
          </dd>
        </div>
      ))}
    </dl>
  ) : null;
}
