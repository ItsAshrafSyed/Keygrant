-- Enforcement never reads this asynchronously replicated projection.
CREATE TABLE IF NOT EXISTS projections (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('credential','settings','audit','usage')),
  data TEXT NOT NULL CHECK(json_valid(data))
);
CREATE INDEX IF NOT EXISTS projections_kind ON projections(kind);
CREATE VIEW IF NOT EXISTS credentials AS SELECT json_extract(data,'$.id') AS id, json_extract(data,'$.hash') AS credential_hash, json_extract(data,'$.policy') AS policy, json_extract(data,'$.status') AS status FROM projections WHERE kind='credential';
CREATE VIEW IF NOT EXISTS audit_logs AS SELECT json_extract(data,'$.id') AS id, json_extract(data,'$.at') AS at, json_extract(data,'$.action') AS action, json_extract(data,'$.target') AS target FROM projections WHERE kind='audit';
CREATE VIEW IF NOT EXISTS aggregated_usage AS SELECT id, data FROM projections WHERE kind='usage';
