CREATE TABLE collections (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 builtin INTEGER NOT NULL DEFAULT 0,
 deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE tasks (
 id TEXT PRIMARY KEY,
 collection_id TEXT NOT NULL REFERENCES collections(id),
 local_id TEXT NOT NULL,
 kind TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 active INTEGER NOT NULL DEFAULT 1,
 UNIQUE(collection_id, local_id)
);
CREATE INDEX tasks_collection ON tasks(collection_id, active);
CREATE TABLE reviews (
 task_id TEXT PRIMARY KEY REFERENCES tasks(id),
 state TEXT NOT NULL CHECK(json_valid(state))
);
CREATE TABLE sessions (
 id TEXT PRIMARY KEY,
 created_at INTEGER NOT NULL,
 completed INTEGER NOT NULL DEFAULT 0,
 state TEXT NOT NULL CHECK(json_valid(state))
);
CREATE TABLE attempts (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 session_id TEXT NOT NULL REFERENCES sessions(id),
 question_id TEXT NOT NULL,
 task_id TEXT NOT NULL REFERENCES tasks(id),
 task_version INTEGER NOT NULL,
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 correct INTEGER NOT NULL,
 practice INTEGER NOT NULL,
 answered_at INTEGER NOT NULL,
 UNIQUE(session_id, question_id)
);
CREATE INDEX attempts_task ON attempts(task_id, answered_at);
