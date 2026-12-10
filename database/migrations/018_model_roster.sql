-- 018: one shared OpenRouter model roster.
-- Review and execute manually. Do not apply this file automatically.

CREATE TABLE IF NOT EXISTS model_roster (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  fetched_at_ms BIGINT NOT NULL,
  models_json JSON NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
