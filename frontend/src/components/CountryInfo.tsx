import ImagePreview from "./ImagePreview";
import type { Country } from "../types";
import { ReadingLink } from "./ReadingLink";
const countryNumber = new Intl.NumberFormat("de-DE");
export default function CountryInfo({
  country,
  onClose,
  announce = true,
}: {
  country?: Country;
  onClose: () => void;
  announce?: boolean;
}) {
  const details = country;
  return (
    <aside
      className="country-info"
      aria-label="Länderinformationen"
      aria-live={announce ? "polite" : undefined}
    >
      {country ? (
        <article className="country-card" key={country.code}>
          <button
            className="country-close"
            aria-label="Länderinformationen schließen"
            onClick={onClose}
          >
            ×
          </button>
          <div className="country-header">
            {details && (
              <ImagePreview
                className="country-flag"
                src={`${import.meta.env.BASE_URL}${details.flag}`}
                alt={`Flagge: ${country.name}`}
              />
            )}
            <div className="country-identity">
              <span className="eyebrow">{country.continent}</span>
              <h3>{country.name}</h3>
            </div>
          </div>
          {details && (
            <>
              <dl className="country-details">
                <dt>Hauptstadt</dt>
                <dd>{details.capitals.join(" · ") || "Keine Hauptstadt"}</dd>
                <dt>Fläche</dt>
                <dd>ca. {countryNumber.format(details.areaKm2)} km²</dd>
                <dt>Einwohnerzahl</dt>
                <dd>
                  ca. {countryNumber.format(details.population)} (
                  {details.populationYear})
                </dd>
              </dl>
              <p className="country-fact">{details.fact}</p>
            </>
          )}
          <ReadingLink url={country.wikipedia_url} />
        </article>
      ) : (
        <div className="country-card">
          <span className="eyebrow">Die Welt entdecken</span>
          <h3>Welches Land interessiert dich?</h3>
          <p>
            Tippe auf ein Land oder einen kleinen Länderpunkt, um mehr zu
            erfahren.
          </p>
        </div>
      )}
    </aside>
  );
}
