import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme, type ThemePreference } from "./theme";
import { api, download, loadConnection, saveConnection } from "./api";
import type {
  Collection,
  CollectionInput,
  Country,
  Item,
  MapItem,
  PointItem,
  GeoDocument,
  Progress,
  Session,
} from "./types";
import WorldLearningView from "./components/WorldLearningView";
import CountryInfo from "./components/CountryInfo";
import TaskView from "./components/TaskView";
import { ReadingLink } from "./components/ReadingLink";
export { ReadingLink } from "./components/ReadingLink";
import CoverImage from "./components/CoverImage";
import CoverDialog from "./components/CoverDialog";
import Editor from "./components/Editor";
import MapLearningView from "./components/MapLearningView";
import PointLearningView from "./components/PointLearningView";
import GeographicLearningView from "./components/GeographicLearningView";
import GeoDetails from "./components/GeoDetails";
import GeoImport from "./components/GeoImport";
import GeoCollectionTools, {
  ArchivedGeography,
} from "./components/GeoCollectionTools";
import { continents } from "./components/PointEditor";
import PwaControls from "./components/PwaControls";
import { scheduleQuizScroll } from "./quiz-scroll";

type Tab = "learn" | "quiz" | "review" | "progress" | "manage" | "settings";
const tabs: { id: Tab; label: string; icon: string }[] = [
  { id: "learn", label: "Lernen", icon: "◇" },
  { id: "quiz", label: "Quiz", icon: "▦" },
  { id: "review", label: "Wiederholen", icon: "↻" },
  { id: "progress", label: "Fortschritt", icon: "▥" },
  { id: "manage", label: "Meine Listen", icon: "☷" },
  { id: "settings", label: "Einstellungen", icon: "⚙" },
];
const headings: Record<Tab, [string, string, string]> = {
  learn: [
    "Lernen",
    "Länder und Fragenlisten",
    "Sieh dir Länder auf der Karte an oder lies deine Fragenlisten. Lerne in deinem Tempo.",
  ],
  quiz: [
    "Quiz",
    "Fragen beantworten",
    "Wähle ein Thema und starte eine Runde mit bis zu zehn Fragen.",
  ],
  review: [
    "Wiederholen",
    "Fehler und fällige Fragen",
    "Korrigiere offene Fehler und beantworte fällige Wiederholungen.",
  ],
  progress: [
    "Fortschritt",
    "Antworten und Termine",
    "Sieh dir deinen Fortschritt und die nächsten Wiederholungen an.",
  ],
  manage: [
    "Meine Listen",
    "Fragenlisten verwalten",
    "Erstelle eigene Listen oder importiere Fragen, die du mit KI vorbereitet hast.",
  ],
  settings: [
    "Einstellungen",
    "Darstellung und Verbindung",
    "Wähle deine Darstellung und verbinde die Anwendung mit deinem persönlichen Revistide-Server.",
  ],
};
function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Etwas ist schiefgegangen. Bitte erneut versuchen.";
}
function date(value: number | null) {
  return value === null
    ? "Noch kein Termin"
    : new Intl.DateTimeFormat("de-DE", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(value);
}
export default function App() {
  const [theme, changeTheme] = useTheme();
  const [tab, setTab] = useState<Tab>("learn");
  const [collections, setCollections] = useState<Collection[]>([]),
    [progress, setProgress] = useState<Progress | null>(null);
  const [source, setSource] = useState("countries"),
    [region, setRegion] = useState("Welt"),
    [explored, setExplored] = useState("");
  const [topic, setTopic] = useState("country");
  const [learningEnabled, setLearningEnabled] = useState(["world:country"]);
  const [session, setSession] = useState<Session | null>(null),
    [pending, setPending] = useState<string | null>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [answerError, setAnswerError] = useState("");
  const [editor, setEditor] = useState<Collection | "new" | null>(null),
    [importText, setImportText] = useState(""),
    [importOpen, setImportOpen] = useState(false),
    [deleteId, setDeleteId] = useState<string | null>(null);
  const [coverCollection, setCoverCollection] = useState<Collection | null>(
    null,
  );
  const [notice, setNotice] = useState("");
  const [geoImport, setGeoImport] = useState<unknown>(null);
  const [geoDocument, setGeoDocument] = useState<GeoDocument | undefined>();
  const [connection, setConnection] = useState(loadConnection);
  const requestBusy = useRef(false);
  const questionHeading = useRef<HTMLHeadingElement>(null);
  const quizArea = useRef<HTMLElement>(null);
  const quizTask = useRef<HTMLDivElement>(null);
  const answerInfo = useRef<HTMLDivElement>(null);
  const [exploration, setExploration] = useState(0);
  const countries = useMemo(
    () =>
      (collections.find((c) => c.id === "countries")?.items || []) as Country[],
    [collections],
  );
  const currentCollection =
    collections.find((c) => c.id === source) || collections[0];
  const ownCollections = collections.filter((c) => c.editable ?? !c.builtin);
  const refresh = useCallback(async (resume = false) => {
    setError("");
    setLoading(true);
    try {
      const [c, p] = await Promise.all([
        api<Collection[]>("/collections"),
        api<Progress>("/progress"),
      ]);
      setCollections(c);
      setProgress(p);
      if (resume) {
        const active = await api<Session | null>("/sessions/active");
        setSession(active);
        if (active) {
          setTab(active.mode === "review" ? "review" : "quiz");
          if (active.topic) setTopic(active.topic);
          if (active.collection_id) setSource(active.collection_id);
          setRegion(active.region);
        }
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh(true);
  }, [refresh]);
  useEffect(() => {
    const topics = collections.find((c) => c.id === "countries")?.quiz_topics;
    if (topics?.length && !topics.some((t) => t.id === topic))
      setTopic("country");
  }, [collections, topic]);
  useEffect(() => {
    const update = () => {
      if (!document.hidden)
        api<Progress>("/progress")
          .then(setProgress)
          .catch(() => {
            /* Keep last known progress; actions surface connection errors. */
          });
    };
    const interval = setInterval(update, 60000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  function navigate(next: Tab) {
    setTab(next);
    setNotice("");
    setAnswerError("");
    if (next === "review" || next === "progress") {
      api<Progress>("/progress")
        .then(setProgress)
        .catch((e) => setError(message(e)));
    }
  }
  async function start(mode: "quiz" | "review") {
    if (requestBusy.current) return;
    requestBusy.current = true;
    setBusy(true);
    setError("");
    setPending(null);
    setAnswerError("");
    setExplored("");
    try {
      setSession(
        await api<Session>("/sessions", "POST", {
          mode,
          collection_id: currentCollection?.id,
          region:
            currentCollection?.id === "countries" &&
            currentCollection.quiz_topics?.find((t) => t.id === topic)
              ?.worldwide
              ? "Welt"
              : region,
          topic: currentCollection?.id === "countries" ? topic : undefined,
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      requestBusy.current = false;
    }
  }
  async function submit(selected: string) {
    if (
      !session ||
      requestBusy.current ||
      session.questions[session.cursor].response
    )
      return;
    requestBusy.current = true;
    setBusy(true);
    setPending(selected);
    setAnswerError("");
    try {
      const result = await api<Session>(
        `/sessions/${session.id}/answers`,
        "POST",
        { question_id: session.questions[session.cursor].id, selected },
      );
      setSession(result);
      setPending(null);
      api<Progress>("/progress")
        .then(setProgress)
        .catch(() => {});
    } catch (e) {
      setAnswerError(message(e));
    } finally {
      setBusy(false);
      requestBusy.current = false;
    }
  }
  const next = useCallback(async () => {
    if (!session || requestBusy.current) return;
    requestBusy.current = true;
    setBusy(true);
    setAnswerError("");
    try {
      setSession(
        await api<Session>(`/sessions/${session.id}/next`, "POST", {
          question_id: session.questions[session.cursor].id,
        }),
      );
      setExplored("");
    } catch (e) {
      setAnswerError(message(e));
    } finally {
      setBusy(false);
      requestBusy.current = false;
    }
  }, [session]);
  async function abandon() {
    if (!session || requestBusy.current) return;
    requestBusy.current = true;
    setBusy(true);
    setAnswerError("");
    try {
      await api(`/sessions/${session.id}`, "DELETE");
      setSession(null);
      setPending(null);
    } catch (e) {
      setAnswerError(message(e));
    } finally {
      setBusy(false);
      requestBusy.current = false;
    }
  }
  async function importCollection(content?: unknown) {
    setBusy(true);
    setError("");
    try {
      const input = content ?? JSON.parse(importText);
      if (
        input &&
        typeof input === "object" &&
        "type" in input &&
        input.type === "FeatureCollection"
      ) {
        setGeoImport(input);
        setImportOpen(false);
        return;
      }
      await api("/collections/import", "POST", input);
      setImportText("");
      setImportOpen(false);
      setNotice("Die Liste wurde importiert.");
      await refresh();
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? "Ungültiges JSON. Bitte die Datei oder den eingefügten Text prüfen."
          : message(e),
      );
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/collections/${id}`, "DELETE");
      setDeleteId(null);
      setSource("countries");
      setSession(null);
      setNotice("Liste gelöscht. Die Antwortstatistik bleibt erhalten.");
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function exportList(collection: Collection) {
    try {
      download(
        `revistide-${collection.title.replace(/[^\p{L}\p{N}-]/gu, "_")}.json`,
        await api<CollectionInput>(`/collections/${collection.id}/export`),
      );
    } catch (e) {
      setError(message(e));
    }
  }
  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    try {
      saveConnection(connection);
      setSession(null);
      setCollections([]);
      setProgress(null);
      setNotice("Verbindungseinstellungen gespeichert.");
      await refresh(true);
    } catch (e) {
      setError(message(e));
    }
  }
  const active =
    session &&
    ((session.mode === "quiz" && tab === "quiz") ||
      (session.mode === "review" && tab === "review"));
  const question =
    active && !session.completed ? session.questions[session.cursor] : null;
  const mapQuestion =
    !!question &&
    [
      "country",
      "capital",
      "flag",
      "map",
      "point_location",
      "geographic",
    ].includes(question.task_type);
  useEffect(() => {
    if (mapQuestion || !question?.response?.correct || busy || answerError)
      return;
    const timer = window.setTimeout(() => void next(), 1600);
    return () => window.clearTimeout(timer);
  }, [question, mapQuestion, busy, answerError, next]);
  const questionId = question?.id;
  useEffect(() => {
    questionHeading.current?.focus({ preventScroll: true });
    if (!questionId) return;
    if (mapQuestion) {
      return scheduleQuizScroll(
        () => quizArea.current,
        () => quizTask.current,
        "question",
      );
    }
    questionHeading.current?.scrollIntoView?.({ block: "nearest" });
  }, [questionId, mapQuestion]);
  useEffect(() => {
    if (!mapQuestion || !question?.response) return;
    return scheduleQuizScroll(
      () => quizArea.current,
      () => answerInfo.current,
      "info",
    );
  }, [question?.id, question?.response, mapQuestion]);
  useEffect(() => {
    if (!mapQuestion || !explored || !question?.response) return;
    return scheduleQuizScroll(
      () => quizArea.current,
      () =>
        quizArea.current?.querySelector<HTMLElement>(".country-info") ?? null,
      "info",
    );
  }, [exploration, explored, question?.id, question?.response, mapQuestion]);
  const exploredCountry = countries.find((c) => c.code === explored);
  const feedback = question && (
    <>
      {question.response && (
        <div
          ref={answerInfo}
          className={`feedback ${question.response.correct ? "success" : "failure"}`}
          role="status"
        >
          <div>
            <strong>
              {question.response.correct ? "✓ Richtig" : "Falsch"}
            </strong>
            <p>
              {question.response.correct
                ? question.answer_style === "typed" ||
                  (question.topic && question.topic !== "country")
                  ? `Die richtige Antwort: ${question.response.answer_label}`
                  : "Die Antwort ist gespeichert."
                : `Die richtige Antwort: ${question.response.answer_label}`}
            </p>
            {question.response.description && (
              <p>{question.response.description}</p>
            )}
            <GeoDetails details={question.response.details} />
            <ReadingLink url={question.response.wikipedia_url} />
          </div>
        </div>
      )}
    </>
  );
  const selectSource = (
    <div className="selection-bar">
      <label>
        Thema
        <select
          value={currentCollection?.id || ""}
          onChange={(e) => {
            setSource(e.target.value);
            setExplored("");
          }}
        >
          {collections.map((c) => (
            <option value={c.id} key={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      {tab === "quiz" &&
        currentCollection?.id === "countries" &&
        currentCollection.quiz_topics && (
          <label>
            Spielmodus
            <select
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
            >
              {currentCollection.quiz_topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        )}
      {(currentCollection?.id === "countries" ||
        ["point_location", "geographic"].includes(
          currentCollection?.task_type || "",
        )) &&
        !(
          (tab === "quiz" &&
            currentCollection?.id === "countries" &&
            currentCollection.quiz_topics?.find((t) => t.id === topic)
              ?.worldwide) ||
          (tab === "quiz" && currentCollection?.geography?.worldwide)
        ) && (
          <label>
            Region
            <select
              value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                setExplored("");
              }}
            >
              {[
                "Welt",
                ...(currentCollection?.id === "countries"
                  ? currentCollection.map_viewports || []
                  : continents),
              ].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        )}
      {!(currentCollection?.id === "countries") && (
        <span className="selection-count">
          {currentCollection?.items.filter(
            (item) =>
              region === "Welt" ||
              ("properties" in item
                ? item.properties.region === region
                : "continent" in item
                  ? item.continent === region
                  : true),
          ).length || 0}{" "}
          Lerninhalte
        </span>
      )}
    </div>
  );
  return (
    <div className={`app-layout${active ? " has-session" : ""}`}>
      <a className="skip-link" href="#main">
        Zum Inhalt
      </a>
      <aside className="sidebar">
        <a
          href="#"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            navigate("learn");
          }}
        >
          <span className="brand-mark">
            r<span>↗</span>
          </span>
          <span>
            revistide
            <span className="brand-caption">Quiz und Wiederholung</span>
          </span>
        </a>
        <span className="nav-caption">Navigation</span>
        <nav aria-label="Hauptnavigation">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => navigate(t.id)}
            >
              <span className="nav-icon" aria-hidden="true">
                {t.icon}
              </span>
              {t.label}
              {t.id === "review" && !!progress?.available_reviews && (
                <span className="nav-badge">{progress.available_reviews}</span>
              )}
            </button>
          ))}
        </nav>
        <span className="personal-label">● Persönliche Nutzung</span>
      </aside>
      <main id="main">
        <header className="topbar">
          <span>{tabs.find((t) => t.id === tab)?.label}</span>
          <span className="topbar-tag">In deinem Tempo</span>
          <PwaControls />
        </header>
        <div className="page-content">
          <div className="hero">
            <span className="eyebrow">{headings[tab][0]}</span>
            <h1>{headings[tab][1]}</h1>
            <p>{headings[tab][2]}</p>
          </div>
          {error && (
            <div role="alert" className="error">
              {error}
              <div className="actions">
                <button onClick={() => void refresh(true)} disabled={loading}>
                  Erneut versuchen
                </button>
                {tab !== "settings" && (
                  <button onClick={() => navigate("settings")}>
                    Verbindung einstellen
                  </button>
                )}
              </div>
            </div>
          )}
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          {loading && (
            <p className="muted" role="status">
              Die Anwendung lädt deine Inhalte …
            </p>
          )}
          {tab === "learn" && (
            <>
              {collections.length > 0 && selectSource}
              {currentCollection?.id === "countries" ? (
                <WorldLearningView
                  countries={countries}
                  reference={currentCollection.map || undefined}
                  region={region}
                  collections={collections}
                  enabled={learningEnabled}
                  onEnabledChange={setLearningEnabled}
                />
              ) : currentCollection?.task_type === "geographic" ? (
                <GeographicLearningView
                  key={currentCollection.id}
                  collection={currentCollection}
                  region={region}
                />
              ) : currentCollection?.task_type === "point_location" ? (
                <PointLearningView
                  key={currentCollection.id}
                  items={currentCollection.items as PointItem[]}
                  region={region}
                />
              ) : currentCollection?.task_type === "map" ? (
                <MapLearningView
                  key={currentCollection.id}
                  items={currentCollection.items as MapItem[]}
                />
              ) : currentCollection ? (
                <div className="learn-list">
                  {(currentCollection.items as Item[]).map((item, i) => (
                    <article className="learn-item" key={item.id}>
                      <span className="item-number">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <div>
                        <h3>{item.question}</h3>
                        <p>{item.answer}</p>
                        <ReadingLink url={item.wikipedia_url} />
                      </div>
                    </article>
                  ))}
                </div>
              ) : null}
              <div className="learning-footer">
                <div>
                  <h3>Wissen prüfen</h3>
                  <p>Beantworte eine Frage nach der anderen.</p>
                </div>
                <button
                  className="primary"
                  disabled={!currentCollection}
                  onClick={() => navigate("quiz")}
                >
                  Zum Quiz
                </button>
              </div>
            </>
          )}
          {(tab === "quiz" || tab === "review") && !active && (
            <>
              {tab === "quiz" ? (
                <section className="panel">
                  {selectSource}
                  <h2>Quizrunde</h2>
                  <p>
                    Eine Runde enthält bis zu zehn Fragen. Du beantwortest jede
                    Frage im eingestellten Antwortstil. Die Anwendung speichert
                    Fehler für spätere Wiederholungen.
                  </p>
                  {currentCollection && !currentCollection.quiz_ready && (
                    <p className="notice">
                      {currentCollection.task_type === "geographic"
                        ? "Füge mindestens einen Ort oder eine Form hinzu."
                        : "Diese Liste braucht mindestens zwei unterschiedliche Antworten. Du kannst sie unter „Meine Listen“ ergänzen."}
                    </p>
                  )}
                  <button
                    className="primary"
                    disabled={busy || !currentCollection?.quiz_ready}
                    onClick={() => void start("quiz")}
                  >
                    Quiz starten
                  </button>
                </section>
              ) : (
                <section className="panel">
                  <div className="review-counts">
                    <div>
                      <strong>{progress?.mistakes || 0}</strong>
                      <span>offene Fehler</span>
                    </div>
                    <div>
                      <strong>{progress?.due || 0}</strong>
                      <span>fällige Wiederholungen</span>
                    </div>
                  </div>
                  <p>
                    Korrigiere zuerst offene Fehler. Wiederhole danach fällige
                    Fragen. Jede Runde enthält bis zu zehn unterschiedliche
                    Fragen aus deinen Themen.
                  </p>
                  <button
                    className="primary"
                    disabled={busy || !progress?.available_reviews}
                    onClick={() => void start("review")}
                  >
                    Wiederholung starten
                  </button>
                  {!progress?.available_reviews && (
                    <p className="muted">
                      Aktuell sind keine Fragen zur Wiederholung verfügbar.{" "}
                      {progress?.next_due_at
                        ? `Nächster Termin: ${date(progress.next_due_at)}.`
                        : "Starte ein Quiz, um deinen Lernstand zu prüfen."}
                    </p>
                  )}
                  {!!progress &&
                    progress.mistakes + progress.due >
                      progress.available_reviews && (
                      <p className="notice">
                        Ergänze einige Listen um weitere unterschiedliche
                        Antworten. Danach kannst du ihre Fragen wiederholen.
                      </p>
                    )}
                </section>
              )}
              <section className="explanation">
                <span>↻</span>
                <div>
                  <h3>Wiederholung mit Abstand</h3>
                  <p>
                    Nach einem Fehler sind zwei richtige Antworten
                    hintereinander nötig. Danach wiederholst du nach 1, 3, 7,
                    14, 30, 30 und 30 Tagen. Ein neuer Fehler startet die Folge
                    neu.
                  </p>
                </div>
              </section>
            </>
          )}
          {active && session.completed && (
            <section className="panel results">
              <span className="result-symbol">✦</span>
              <span className="eyebrow">Runde abgeschlossen</span>
              <h2>Ergebnis</h2>
              <p className="result-score">
                {session.questions.filter((q) => q.response?.correct).length}
                <span> / {session.questions.length}</span>
              </p>
              <p>richtig beantwortet</p>
              <p className="muted">
                Deine Antworten sind gespeichert. Fehler und fällige
                Wiederholungen findest du unter „Wiederholen“.
              </p>
              <div className="actions">
                <button
                  className="primary"
                  onClick={() => {
                    setSession(null);
                    void refresh();
                  }}
                >
                  Neue Runde
                </button>
                <button
                  onClick={() => {
                    setSession(null);
                    navigate("progress");
                  }}
                >
                  Fortschritt ansehen
                </button>
              </div>
            </section>
          )}
          {question && session && (
            <section
              className={`quiz-area${mapQuestion ? " country-quiz" : ""}`}
              ref={quizArea}
              aria-label="Aktuelle Frage"
            >
              <div className="quiz-header">
                <div className="round-meta">
                  <span>
                    {session.mode === "review" ? "Wiederholung" : "Quizrunde"} ·{" "}
                    {session.cursor + 1} / {session.questions.length}
                  </span>
                  <button
                    className="text-button"
                    disabled={busy}
                    onClick={() => void abandon()}
                  >
                    Runde beenden
                  </button>
                </div>
                <div className="round-track">
                  <span
                    style={{
                      width: `${((session.cursor + (question.response ? 1 : 0)) / session.questions.length) * 100}%`,
                    }}
                  />
                </div>
                <div className="question-heading">
                  <span className="eyebrow">
                    {question.topic_label ||
                      collections
                        .find((c) => c.id === "countries")
                        ?.quiz_topics?.find((t) => t.id === question.topic)
                        ?.label ||
                      (question.task_type === "point_location"
                        ? "Orte finden"
                        : question.task_type === "map"
                          ? "Auf Karte finden"
                          : question.task_type === "country"
                            ? "Länder finden"
                            : "Fragenliste")}
                  </span>
                  <h2 ref={questionHeading} tabIndex={-1}>
                    {question.prompt}
                  </h2>
                  {question.flag && (
                    <img
                      className="quiz-flag"
                      src={`${import.meta.env.BASE_URL}${question.flag}`}
                      alt="Gesuchte Flagge"
                    />
                  )}
                  <p>
                    {["country", "capital", "flag"].includes(question.task_type)
                      ? "Tippe auf das gesuchte Land."
                      : ["map", "point_location", "geographic"].includes(
                            question.task_type,
                          )
                        ? "Wähle die gesuchte Fläche oder den gesuchten Punkt."
                        : question.answer_style === "typed"
                          ? "Gib die richtige Antwort ein."
                          : "Wähle die richtige Antwort."}
                  </p>
                  {question.response && (
                    <button
                      className="primary question-continue"
                      disabled={busy}
                      onClick={() => void next()}
                    >
                      {session.cursor + 1 === session.questions.length
                        ? "Ergebnis ansehen"
                        : "Weiter"}
                    </button>
                  )}
                </div>
                {!mapQuestion && feedback}
              </div>
              <div
                className={
                  ["country", "capital", "flag"].includes(question.task_type) &&
                  question.response
                    ? "map-explorer"
                    : undefined
                }
              >
                <div className="quiz-task" ref={quizTask}>
                  <TaskView
                    key={question.id}
                    question={question}
                    countries={countries}
                    region={session.mode === "review" ? "Welt" : session.region}
                    disabled={busy || !!pending}
                    pending={pending}
                    onAnswer={(code) => void submit(code)}
                    onExplore={(code) => {
                      setExplored(code);
                      setExploration((value) => value + 1);
                    }}
                  />
                  {mapQuestion && feedback}
                </div>
                {["country", "capital", "flag"].includes(question.task_type) &&
                  question.response && (
                    <CountryInfo
                      country={exploredCountry}
                      onClose={() => setExplored("")}
                    />
                  )}
              </div>
              {answerError && (
                <div className="error" role="alert">
                  {answerError}
                  {pending && (
                    <div className="actions">
                      <button
                        disabled={busy}
                        onClick={() => void submit(pending)}
                      >
                        Antwort erneut speichern
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
          {tab === "progress" && progress && (
            <>
              <div className="stats-grid">
                <Stat label="Antworten insgesamt" value={progress.attempts} />
                <Stat
                  label="Richtige Antworten"
                  value={`${progress.attempts ? Math.round((progress.correct / progress.attempts) * 100) : 0} %`}
                />
                <Stat
                  label="Lerninhalte mit mindestens einer Antwort"
                  value={progress.covered}
                />
                <Stat label="Aktive Lerninhalte" value={progress.available} />
              </div>
              <section className="panel">
                <h2>Deine letzten 100 Antworten</h2>
                <p>
                  {progress.recent_correct} von {progress.recent_attempts}{" "}
                  richtig beantwortet.
                </p>
                <div className="round-track">
                  <span
                    style={{
                      width: `${progress.recent_attempts ? (progress.recent_correct / progress.recent_attempts) * 100 : 0}%`,
                    }}
                  />
                </div>
              </section>
              <section className="panel">
                <h2>Fehler und geplante Wiederholungen</h2>
                <p className="muted">
                  {progress.mistakes} offene Fehler · {progress.scheduled}{" "}
                  geplante Wiederholungen · {progress.due} davon fällig
                </p>
                {!progress.reviews.length ? (
                  <p>
                    Noch keine offenen Fehler oder geplanten Wiederholungen.
                  </p>
                ) : (
                  <ul className="review-list">
                    {progress.reviews.map((entry) => (
                      <li key={entry.task_id}>
                        <span>{entry.label}</span>
                        <span className="review-status">
                          {entry.state.status === "correction"
                            ? `${entry.state.streak} von 2 richtig`
                            : `${entry.state.due_at <= progress.server_time ? "Fällig" : date(entry.state.due_at)} · ${entry.state.stage} von 7 geschafft`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
          {tab === "manage" &&
            (geoImport ? (
              <GeoImport
                data={geoImport}
                onCancel={() => setGeoImport(null)}
                onMapped={(document) => {
                  setGeoImport(null);
                  setGeoDocument(document);
                  setEditor("new");
                }}
              />
            ) : editor ? (
              <section className="panel">
                <h2>
                  {editor === "new" ? "Neue Fragenliste" : "Liste bearbeiten"}
                </h2>
                <Editor
                  key={editor === "new" ? "new" : editor.id}
                  collection={editor === "new" ? undefined : editor}
                  initialDocument={geoDocument}
                  onCancel={() => {
                    setEditor(null);
                    setGeoDocument(undefined);
                  }}
                  onSaved={() => {
                    setEditor(null);
                    setGeoDocument(undefined);
                    setSession(null);
                    setNotice("Liste gespeichert.");
                    void refresh();
                  }}
                />
              </section>
            ) : (
              <>
                <div className="manage-toolbar">
                  <button
                    className="primary"
                    onClick={() => {
                      setGeoDocument(undefined);
                      setEditor("new");
                    }}
                  >
                    + Neue Liste
                  </button>
                  <button onClick={() => setImportOpen(!importOpen)}>
                    JSON importieren
                  </button>
                  <a
                    href={`${import.meta.env.BASE_URL}examples/collection.json`}
                    download
                  >
                    Beispiel-JSON herunterladen
                  </a>
                  <a
                    href={`${import.meta.env.BASE_URL}examples/geographic-collection.json`}
                    download
                  >
                    GeoJSON-Listen-Beispiel herunterladen
                  </a>
                  <a
                    href={`${import.meta.env.BASE_URL}examples/point-collection.json`}
                    download
                  >
                    Ortslisten-Beispiel herunterladen
                  </a>
                  <a
                    href={`${import.meta.env.BASE_URL}examples/map-collection.json`}
                    download
                  >
                    Kartenfragen-Beispiel herunterladen
                  </a>
                </div>
                {importOpen && (
                  <section className="panel">
                    <h2>Fragenliste importieren</h2>
                    <p>
                      Wähle eine JSON-Datei oder füge den Inhalt ein. Der Import
                      erstellt eine neue Liste.
                    </p>
                    <label>
                      JSON-Datei
                      <input
                        type="file"
                        accept=".json,application/json"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            if (f.size > 5 * 1024 * 1024) {
                              setError(
                                "Die Datei darf maximal 5 MB groß sein.",
                              );
                              return;
                            }
                            f.text()
                              .then(setImportText)
                              .catch(() =>
                                setError("Datei konnte nicht gelesen werden."),
                              );
                          }
                        }}
                      />
                    </label>
                    <label>
                      JSON-Inhalt
                      <textarea
                        className="json-input"
                        value={importText}
                        onChange={(e) => setImportText(e.target.value)}
                        placeholder={
                          '{"schema_version": 1, "task_type": "multiple_choice", ...}'
                        }
                      />
                    </label>
                    <button
                      className="primary"
                      disabled={busy || !importText.trim()}
                      onClick={() => void importCollection()}
                    >
                      Liste importieren
                    </button>
                  </section>
                )}
                {ownCollections.length ? (
                  <div className="collection-grid">
                    {coverCollection && (
                      <CoverDialog
                        key={coverCollection.id}
                        collection={coverCollection}
                        onClose={() => setCoverCollection(null)}
                        onSaved={(updated) => {
                          setCollections((previous) =>
                            previous.map((collection) =>
                              collection.id === updated.id
                                ? updated
                                : collection,
                            ),
                          );
                          setCoverCollection(null);
                        }}
                      />
                    )}
                    {ownCollections.map((c) => (
                      <article className="collection-card" key={c.id}>
                        <CoverImage key={c.cover_image} src={c.cover_image} />
                        <span className="eyebrow">
                          {c.task_type === "geographic"
                            ? c.origin
                              ? "Gebündelte geografische Liste"
                              : "Geografische Liste"
                            : "Fragenliste"}
                        </span>
                        <h2>{c.title}</h2>
                        <p>
                          {c.items.length} Fragen ·{" "}
                          {c.quiz_ready
                            ? "Quiz verfügbar"
                            : "Weitere unterschiedliche Antworten nötig"}
                        </p>
                        <div className="actions">
                          <button
                            onClick={() => {
                              setSource(c.id);
                              navigate("learn");
                            }}
                          >
                            Lernen
                          </button>
                          {[
                            "multiple_choice",
                            "point_location",
                            "geographic",
                          ].includes(c.task_type) && (
                            <button onClick={() => setEditor(c)}>
                              Bearbeiten
                            </button>
                          )}
                          <button onClick={() => setCoverCollection(c)}>
                            Titelbild
                          </button>
                          <button onClick={() => void exportList(c)}>
                            Exportieren
                          </button>
                          {c.task_type === "geographic" && (
                            <GeoCollectionTools
                              collection={c}
                              onUpdated={() => {
                                setSession(null);
                                void refresh();
                              }}
                            />
                          )}
                          <button
                            className="text-button danger"
                            onClick={() => setDeleteId(c.id)}
                          >
                            {c.task_type === "geographic"
                              ? "Archivieren"
                              : "Löschen"}
                          </button>
                        </div>
                        {c.task_type === "map" && (
                          <p className="muted">
                            Kartenfragen werden über JSON oder die API
                            bearbeitet.
                          </p>
                        )}
                        {deleteId === c.id && (
                          <div className="notice">
                            <p>
                              „{c.title}“ und ihre aktiven Wiederholungen
                              {c.task_type === "geographic"
                                ? "archivieren?"
                                : "löschen?"}{" "}
                              Die bisherige Statistik bleibt erhalten.
                            </p>
                            <button
                              disabled={busy}
                              onClick={() => void remove(c.id)}
                            >
                              {c.task_type === "geographic"
                                ? "Jetzt archivieren"
                                : "Jetzt löschen"}
                            </button>
                            <button onClick={() => setDeleteId(null)}>
                              Abbrechen
                            </button>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                ) : (
                  <section className="panel empty-state">
                    <span>☷</span>
                    <h2>Noch keine Fragenlisten</h2>
                    <p>
                      Erstelle eine Fragenliste oder nutze das Beispiel-JSON als
                      Vorlage für Fragen, die du mit KI erstellst.
                    </p>
                    <button onClick={() => setEditor("new")}>
                      Erste Liste erstellen
                    </button>
                  </section>
                )}
                <ArchivedGeography onUpdated={() => void refresh()} />
                <section className="explanation">
                  <span>✦</span>
                  <div>
                    <h3>Mit KI neue Inhalte erstellen</h3>
                    <p>
                      Lade das Beispiel-JSON herunter und nutze es als Vorlage.
                      Bitte deine KI um Fragen und kurze, eindeutige Antworten
                      zu einem Thema. Importierte Inhalte kannst du anschließend
                      prüfen und bearbeiten.
                    </p>
                    <a
                      href={`${import.meta.env.BASE_URL}collection.schema.json`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      JSON-Schema öffnen
                    </a>
                  </div>
                </section>
              </>
            ))}
          {tab === "settings" && (
            <>
              <section
                className="panel appearance-panel"
                aria-labelledby="appearance-heading"
              >
                <h2 id="appearance-heading">Darstellung</h2>
                <p>
                  Wähle Hell oder Dunkel. Mit System folgt die Darstellung den
                  Einstellungen deines Geräts.
                </p>
                <label>
                  Farbschema
                  <select
                    value={theme}
                    onChange={(event) =>
                      changeTheme(event.target.value as ThemePreference)
                    }
                  >
                    <option value="light">Hell</option>
                    <option value="dark">Dunkel</option>
                    <option value="system">System</option>
                  </select>
                </label>
              </section>
              <form className="panel connection-form" onSubmit={saveSettings}>
                <h2>Backend-Verbindung</h2>
                <p>
                  Der Browser speichert die Adresse und deinen persönlichen
                  API-Token nur lokal. Dein Server speichert die Lerninhalte und
                  deinen Fortschritt.
                </p>
                <label>
                  Backend-Adresse
                  <input
                    type="url"
                    value={connection.origin}
                    onChange={(e) =>
                      setConnection({ ...connection, origin: e.target.value })
                    }
                    placeholder="https://revistide-api.example.de"
                  />
                </label>
                <p className="field-help">
                  Wenn das Backend unter derselben Adresse über /api erreichbar
                  ist, lass dieses Feld leer.
                </p>
                <label>
                  Persönlicher API-Token
                  <input
                    type="password"
                    autoComplete="off"
                    value={connection.token}
                    onChange={(e) =>
                      setConnection({ ...connection, token: e.target.value })
                    }
                    placeholder="Dein Token vom Server"
                  />
                </label>
                <button className="primary" disabled={loading}>
                  Speichern und verbinden
                </button>
              </form>
            </>
          )}
          <footer className="page-footer">
            <details className="map-help">
              <summary>Kartenhilfe</summary>
              <p>
                Tippe auf eine Fläche oder einen Punkt, um eine Auswahl zu
                treffen. Zoome mit zwei Fingern. Wenn die Karte vergrößert ist,
                ziehe sie zum Verschieben.
              </p>
            </details>
            <span>revistide · Lernen und Wiederholen</span>
            <a
              href={`${import.meta.env.BASE_URL}licenses/ATTRIBUTION.md`}
              target="_blank"
              rel="noreferrer"
            >
              Karte und Datenquellen
            </a>
          </footer>
        </div>
      </main>
    </div>
  );
}
function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <article className="stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </article>
  );
}
