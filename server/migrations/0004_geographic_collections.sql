ALTER TABLE collections ADD COLUMN geo_settings TEXT CHECK(geo_settings IS NULL OR json_valid(geo_settings));
ALTER TABLE collections ADD COLUMN bundled_origin TEXT;
CREATE TABLE geographic_features (
 collection_id TEXT NOT NULL REFERENCES collections(id),
 local_id TEXT NOT NULL,
 task_id TEXT NOT NULL UNIQUE REFERENCES tasks(id),
 feature TEXT NOT NULL CHECK(json_valid(feature)),
 PRIMARY KEY(collection_id,local_id)
);
CREATE TABLE geographic_snapshots (
 collection_id TEXT NOT NULL REFERENCES collections(id),
 version TEXT NOT NULL,
 document TEXT NOT NULL CHECK(json_valid(document)),
 PRIMARY KEY(collection_id,version)
);
