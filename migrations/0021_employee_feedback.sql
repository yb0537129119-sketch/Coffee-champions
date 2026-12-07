CREATE TABLE IF NOT EXISTS employee_feedback (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 branch TEXT NOT NULL CHECK(branch IN ('ביתר עילית A','ביתר עילית B')),
 employee TEXT NOT NULL,
 rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
 answers_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_employee_feedback_created ON employee_feedback(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_employee_feedback_branch ON employee_feedback(branch,created_at DESC);
