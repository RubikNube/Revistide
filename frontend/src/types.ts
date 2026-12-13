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
export interface MapDefinition {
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
  answer_style?: AnswerStyle;
  cover_image?: string | null;
  id: string;
  title: string;
  builtin: boolean;
  task_type: string;
  items: (Item | Country | MapItem)[];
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
export type CollectionInput = MultipleChoiceInput | MapCollectionInput;
export interface Feedback {
  selected: string;
  correct: boolean;
  expected: string;
  answer_label: string;
  wikipedia_url?: string;
}
export interface Question {
  answer_style?: AnswerStyle;
  map?: MapReference;
  id: string;
  task_type: string;
  prompt: string;
  options: { id: string; label: string }[];
  response: Feedback | null;
}
export interface Session {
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
