-- Required by the React and Streamlit authentication flows.
-- The server also attempts this CREATE TABLE IF NOT EXISTS at startup.
CREATE TABLE IF NOT EXISTS IOB.login_lock
(
    emp_id String,
    failed_attempts UInt8,
    locked_until Nullable(DateTime),
    status LowCardinality(String),
    updated_at DateTime DEFAULT now()
)
ENGINE = MergeTree
ORDER BY (emp_id, updated_at);
