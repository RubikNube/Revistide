CREATE TABLE packages (
 id TEXT PRIMARY KEY REFERENCES collections(id),
 version TEXT NOT NULL,
 catalog TEXT NOT NULL
);
CREATE TABLE package_snapshots (
 id TEXT NOT NULL REFERENCES packages(id),
 version TEXT NOT NULL,
 document TEXT NOT NULL,
 archive BLOB NOT NULL,
 PRIMARY KEY(id, version)
);
