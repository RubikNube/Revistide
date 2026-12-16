import type { Geometry } from "geojson";
export type GeoGeometry = Exclude<Geometry, { type: "GeometryCollection" }>;
export interface GeoFeature {
  type: "Feature";
  id: string;
  geometry: GeoGeometry;
  properties: {
    name: string;
    question?: string;
    description?: string;
    wikipedia_url?: string;
    region?: string;
    [key: string]: unknown;
  };
}
export interface GeoSettings {
  style: {
    color: string;
    point_symbol: "circle" | "triangle" | "square" | "diamond";
    line_width: number;
    fill_opacity: number;
  };
  render_plane: "above_land" | "below_land";
  order: number;
  include_in_mixed: boolean;
  worldwide: boolean;
  fields: { key: string; label: string; unit?: string }[];
}
export interface GeoReference {
  id: string;
  version: string;
}
export interface GeoDataset {
  type: "FeatureCollection";
  features: GeoFeature[];
  geography: GeoSettings;
}
export interface GeoDocument {
  schema_version: 2;
  task_type: "geographic";
  title: string;
  geography: GeoSettings;
  cover_image?: string | null;
  items: GeoFeature[];
}
export interface Detail {
  label: string;
  value: unknown;
  unit?: string | null;
}
export interface MapReference {
  id: string;
  version: string;
  viewport_id?: string;
}
export interface MapFeature {
  id: string;
  label: string;
  anchor?: [number, number] | null;
}
export interface PointItem {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  question?: string;
  continent?: string;
  description?: string;
  wikipedia_url?: string;
}
export interface PointFeature {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
}
export interface LearningFeature extends MapFeature {
  geometry?: GeoGeometry;
  properties?: GeoFeature["properties"];
  details?: Detail[];
  description?: string;
  wikipedia_url?: string;
  latitude?: number;
  longitude?: number;
  country?: Country;
}
export interface LearningLayer {
  id: string;
  title: string;
  builtin: boolean;
  kind: "country" | "map" | "point_location" | "geographic";
  geography?: GeoSettings;
  geo?: GeoReference;
  selection: "shape" | "river" | "anchor" | "geometry";
  color?: string;
  map?: MapReference;
  features: LearningFeature[];
}
export interface ResolvedLearningLayer extends LearningLayer {
  svg?: string;
}
export interface QuizTopic {
  id: string;
  label: string;
  worldwide: boolean;
}
export interface MapDefinition {
  selection?: "river" | "anchor" | "shape";
  id: string;
  title: string;
  version: string;
  features: MapFeature[];
  viewports: Record<
    string,
    { x: number; y: number; width: number; height: number }
  >;
}
export interface MapItem {
  id: string;
  question: string;
  map_id: string;
  answer_feature_id: string;
  viewport_id?: string;
  wikipedia_url?: string;
}
export interface Item {
  id: string;
  question: string;
  answer: string;
  wikipedia_url?: string;
}
export interface Country {
  code: string;
  name: string;
  continent: string;
  anchor: [number, number];
  marker: boolean;
  wikipedia_url: string;
  capitals: string[];
  areaKm2: number;
  population: number;
  populationYear: number;
  flag: string;
  fact: string;
}
export type AnswerStyle = "multiple_choice" | "typed";
export interface Collection {
  package?: PackageRef;
  answer_style?: AnswerStyle;
  cover_image?: string | null;
  id: string;
  title: string;
  builtin: boolean;
  task_type: string;
  items: (Item | Country | MapItem | PointItem | GeoFeature)[];
  geography?: GeoSettings;
  editable?: boolean;
  origin?: string | null;
  quiz_topics?: QuizTopic[];
  map?: MapReference | null;
  map_viewports?: string[];
  quiz_ready: boolean;
}
export interface MultipleChoiceInput {
  answer_style?: AnswerStyle;
  cover_image?: string | null;
  schema_version: 1;
  task_type: "multiple_choice";
  title: string;
  items: Item[];
}
export interface MapCollectionInput {
  cover_image?: string | null;
  schema_version: 1;
  task_type: "map";
  title: string;
  items: MapItem[];
}
export interface PointCollectionInput {
  schema_version: 1;
  task_type: "point_location";
  title: string;
  cover_image?: string | null;
  items: PointItem[];
}
export type CollectionInput =
  MultipleChoiceInput | MapCollectionInput | PointCollectionInput | GeoDocument;
export interface Feedback {
  details?: Detail[];
  description?: string;
  selected: string;
  correct: boolean;
  expected: string;
  answer_label: string;
  wikipedia_url?: string;
}
export interface Question {
  collection_id?: string;
  package?: PackageQuestion;
  geo?: GeoReference;
  topic_label?: string;
  topic?: string;
  flag?: string;
  point_features?: PointFeature[];
  answer_style?: AnswerStyle;
  map?: MapReference;
  id: string;
  task_type: string;
  prompt: string;
  options: { id: string; label: string }[];
  response: Feedback | null;
}
export interface Session {
  all_collections?: boolean;
  question_count?: number | null;
  retry_of?: string | null;
  collection_id?: string | null;
  topic?: string | null;
  id: string;
  mode: "quiz" | "review";
  region: string;
  cursor: number;
  completed: boolean;
  questions: Question[];
}
export type ReviewState =
  | { status: "correction"; streak: number }
  | { status: "review"; stage: number; due_at: number };
export interface Progress {
  attempts: number;
  correct: number;
  covered: number;
  available: number;
  recent_attempts: number;
  recent_correct: number;
  mistakes: number;
  due: number;
  scheduled: number;
  available_reviews: number;
  next_due_at: number | null;
  server_time: number;
  reviews: {
    task_id: string;
    task_type: string;
    answer_style?: AnswerStyle;
    label: string;
    state: ReviewState;
  }[];
}

export interface PackageRef {
  id: string;
  version: string;
}
export interface PackageQuestion extends PackageRef {
  layer: string;
  format: string;
  image?: string;
  target?: string;
  highlight: boolean;
}
