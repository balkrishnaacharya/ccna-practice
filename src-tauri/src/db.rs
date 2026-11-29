use rusqlite::{params, Connection, OptionalExtension, Result, TransactionBehavior};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use std::time::{SystemTime, UNIX_EPOCH};

/// Run `f` inside a `BEGIN IMMEDIATE` transaction.
///
/// `BEGIN DEFERRED` (rusqlite's default) lets two writers upgrade to a write
/// lock at the same time and one of them fails with SQLITE_BUSY. Taking the
/// RESERVED lock up front serializes writers, which matters most on Android
/// where the database lives on slower shared storage.
pub fn with_immediate_tx<T>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> Result<T>,
) -> Result<T> {
    conn.execute_batch("BEGIN IMMEDIATE;")?;
    match f(conn) {
        Ok(value) => {
            conn.execute_batch("COMMIT;")?;
            Ok(value)
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK;");
            Err(err)
        }
    }
}

/// Same as `with_immediate_tx` for call sites that already use `String` errors.
pub fn with_immediate_tx_string<T>(
    conn: &Connection,
    f: impl FnOnce(&Connection) -> Result<T, String>,
) -> Result<T, String> {
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| format!("failed to begin transaction: {e}"))?;
    match f(conn) {
        Ok(value) => {
            conn.execute_batch("COMMIT;")
                .map_err(|e| format!("failed to commit transaction: {e}"))?;
            Ok(value)
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK;");
            Err(err)
        }
    }
}

// Bundled question bank embedded at compile time.
pub static BUNDLED_DB: &[u8] = include_bytes!("../resources/ccna.db");

// Version of the bundled question bank. synced into the user DB as the
// `bank_version` setting so repeated syncs are idempotent.
pub static BUNDLED_BANK_VERSION: &str = "2307-30183b0d5876";

/// The connection is shared through an Arc so the Db registered on the
/// Builder and the Db observed by commands always point at the same connection,
/// even though Android gives setup and commands different StateManagers.
static SHARED_CONNECTION: OnceLock<Arc<ReadyConnection>> = OnceLock::new();

static READY: OnceLock<(Mutex<bool>, Condvar)> = OnceLock::new();

fn ready_state() -> &'static (Mutex<bool>, Condvar) {
    READY.get_or_init(|| (Mutex::new(false), Condvar::new()))
}

/// Commands can be invoked by the Android WebView while setup is still opening
/// the database. Block until setup installs the real connection (bounded so a
/// stuck startup cannot hang every command forever).
fn wait_ready() {
    let (lock, cvar) = ready_state();
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut ready = match lock.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    while !*ready && Instant::now() < deadline {
        let (guard, _) = match cvar.wait_timeout(ready, Duration::from_millis(250)) {
            Ok(result) => result,
            Err(poisoned) => poisoned.into_inner(),
        };
        ready = guard;
    }
}

/// A Mutex that never hands out the placeholder connection before setup has
/// installed the real one. Commands keep calling `db.0.lock()` unchanged.
pub struct ReadyConnection(Mutex<Connection>);

impl ReadyConnection {
    pub fn lock(&self) -> std::sync::LockResult<std::sync::MutexGuard<'_, Connection>> {
        wait_ready();
        self.0.lock()
    }
}

pub struct Db(pub Arc<ReadyConnection>);

impl Db {
    /// Used by integration tests that build their own isolated Db.
    pub fn new(conn: Connection) -> Self {
        let (lock, cvar) = ready_state();
        if let Ok(mut ready) = lock.lock() {
            *ready = true;
        }
        cvar.notify_all();
        Db(Arc::new(ReadyConnection(Mutex::new(conn))))
    }
}

/// Swap the shared placeholder connection for the real one opened in setup.
pub fn install_connection(conn: Connection) -> bool {
    let shared = shared_connection();
    let mut guard = match shared.0.lock() {
        Ok(guard) => guard,
        Err(_) => return false,
    };
    *guard = conn;
    drop(guard);
    let (lock, cvar) = ready_state();
    if let Ok(mut ready) = lock.lock() {
        *ready = true;
    }
    cvar.notify_all();
    true
}

pub fn shared_connection() -> Arc<ReadyConnection> {
    SHARED_CONNECTION
        .get_or_init(|| Arc::new(ReadyConnection(Mutex::new(
            Connection::open_in_memory().expect("sqlite in-memory must be available"),
        ))))
        .clone()
}

pub fn init(path: &Path) -> Result<Connection> {
    let conn = Connection::open(path)?;
    // journal_mode cannot be changed once a transaction is open.
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys = ON;")?;

    with_immediate_tx(&conn, |conn| {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS questions (
            id INTEGER PRIMARY KEY,
            stem TEXT NOT NULL,
            explanation TEXT,
            domain TEXT NOT NULL,
            subtopic TEXT,
            difficulty TEXT NOT NULL DEFAULT 'medium',
            source TEXT
        );

        CREATE TABLE IF NOT EXISTS choices (
            id INTEGER PRIMARY KEY,
            question_id INTEGER NOT NULL REFERENCES questions(id),
            text TEXT NOT NULL,
            is_correct INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY,
            mode TEXT NOT NULL,
            started_at INTEGER NOT NULL,
            ended_at INTEGER,
            score INTEGER DEFAULT 0,
            total INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS answers (
            id INTEGER PRIMARY KEY,
            session_id INTEGER REFERENCES sessions(id),
            question_id INTEGER REFERENCES questions(id),
            correct INTEGER NOT NULL,
            time_spent_ms INTEGER,
            answered_at INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS flags (
            id INTEGER PRIMARY KEY,
            question_id INTEGER UNIQUE REFERENCES questions(id),
            note TEXT,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS flashcards (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            question_id INTEGER NOT NULL UNIQUE,
            front TEXT NOT NULL,
            back TEXT NOT NULL,
            ease_factor REAL NOT NULL DEFAULT 2.5,
            interval_days REAL NOT NULL DEFAULT 0,
            repetitions INTEGER NOT NULL DEFAULT 0,
            due_date TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS question_notes (
            question_id INTEGER NOT NULL PRIMARY KEY,
            note TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS user_question_stats (
            id INTEGER PRIMARY KEY,
            question_id INTEGER NOT NULL UNIQUE REFERENCES questions(id),
            times_seen INTEGER NOT NULL DEFAULT 0,
            times_correct INTEGER NOT NULL DEFAULT 0,
            last_seen_at INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS idx_q_domain ON questions(domain);
        CREATE INDEX IF NOT EXISTS idx_q_difficulty ON questions(difficulty);

        CREATE TABLE IF NOT EXISTS question_bank_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS notification_preferences (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS notification_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            occurred_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
            dismissed_at INTEGER
        );

        CREATE TABLE IF NOT EXISTS exam_drafts (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            questions_json TEXT NOT NULL,
            answers_json TEXT NOT NULL,
            seconds_remaining INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        ",
    )?;

    // Initialize default metadata rows (idempotent).
    conn.execute(
        "INSERT OR IGNORE INTO question_bank_metadata (key, value) VALUES ('bank_version', ?1)",
        params![BUNDLED_BANK_VERSION],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO question_bank_metadata (key, value) VALUES ('schema_version', '1')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO question_bank_metadata (key, value) VALUES ('total_active_questions', '0')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO question_bank_metadata (key, value) VALUES ('generation_timestamp', '')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO question_bank_metadata (key, value) VALUES ('source_revision', '')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO question_bank_metadata (key, value) VALUES ('content_checksum', '')",
        [],
    )?;

    // Default notification preferences (idempotent).
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_enabled', '1')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_reminder_time', '09:00')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_quiet_start', '21:00')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_quiet_end', '08:00')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_review_threshold', '3')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_weekly_summary', '0')",
        [],
    )?;
    conn.execute(
        "INSERT OR IGNORE INTO notification_preferences (key, value) VALUES ('notif_streak_at_risk', '1')",
        [],
    )?;

    // --- Idempotent migrations ---

    // Task 1: multi_select column on questions
    let has_multi_select: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('questions') WHERE name='multi_select'",
        [],
        |r| r.get(0),
    )?;
    if has_multi_select == 0 {
        conn.execute(
            "ALTER TABLE questions ADD COLUMN multi_select INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    // answered_at on answers (pre-existing migration)
    let has_answered_at: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('answers') WHERE name='answered_at'",
        [],
        |r| r.get(0),
    )?;
    if has_answered_at == 0 {
        conn.execute(
            "ALTER TABLE answers ADD COLUMN answered_at INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    // Task 3: selected_choice_ids JSON column on answers
    let has_selected_ids: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('answers') WHERE name='selected_choice_ids'",
        [],
        |r| r.get(0),
    )?;
    if has_selected_ids == 0 {
        conn.execute(
            "ALTER TABLE answers ADD COLUMN selected_choice_ids TEXT NOT NULL DEFAULT '[]'",
            [],
        )?;
    }

    // Task 3: is_correct alias column (store 0/1 redundantly for fast history queries)
    // Note: 'correct' column already exists; we alias it via is_correct in queries.

    // Task 3: duration_sec column on sessions
    let has_duration: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('sessions') WHERE name='duration_sec'",
        [],
        |r| r.get(0),
    )?;
    if has_duration == 0 {
        conn.execute(
            "ALTER TABLE sessions ADD COLUMN duration_sec INTEGER NOT NULL DEFAULT 0",
            [],
        )?;
    }

    // Content-based uniqueness: normalized stem + sorted choice texts. Populated
    // by the import pipeline, which also backfills rows from older databases.
    // NULL is allowed for legacy rows so opening the app never fails on a
    // duplicate that predates the fingerprint.
    let has_content_hash: i64 = conn.query_row(
        "SELECT COUNT(*) FROM pragma_table_info('questions') WHERE name='content_hash'",
        [],
        |r| r.get(0),
    )?;
    if has_content_hash == 0 {
        conn.execute("ALTER TABLE questions ADD COLUMN content_hash TEXT", [])?;
    }
    conn.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_q_content_hash
         ON questions(content_hash) WHERE content_hash IS NOT NULL",
        [],
    )?;

    // --- Spaced repetition (SM-2) columns on user_question_stats ---
    for (col, ddl) in [
        ("ease_factor", "ALTER TABLE user_question_stats ADD COLUMN ease_factor REAL NOT NULL DEFAULT 2.5"),
        ("interval_days", "ALTER TABLE user_question_stats ADD COLUMN interval_days INTEGER NOT NULL DEFAULT 0"),
        ("repetitions", "ALTER TABLE user_question_stats ADD COLUMN repetitions INTEGER NOT NULL DEFAULT 0"),
        ("next_review_at", "ALTER TABLE user_question_stats ADD COLUMN next_review_at INTEGER NOT NULL DEFAULT 0"),
        ("confidence", "ALTER TABLE user_question_stats ADD COLUMN confidence TEXT NOT NULL DEFAULT 'unsure'"),
    ] {
        let exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM pragma_table_info('user_question_stats') WHERE name=?1",
                params![col],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if exists == 0 {
            conn.execute(ddl, [])?;
        }
    }

    Ok(())
    })?;

    Ok(conn)
}

/// Merge questions from the bundled seed DB into the user database.
///
/// Preserves user progress (answers, flags, stats, settings) and never
/// overwrites user-specific data. Uses a transaction so a failed sync rolls
/// back completely. Repeated syncs are idempotent: questions already present
/// (matched by `content_hash`, or by stem when `content_hash` is NULL) are
/// backfilled and skipped; new questions are inserted with their choices.
///
/// When a legacy row has a `content_hash` that matches a bundled question but
/// different choices (a stale hash), the legacy hash is cleared and the
/// bundled question is inserted as new.
///
/// Returns the number of newly added questions.
pub fn sync_bundled_bank(
    conn: &mut Connection,
    seed_path: &Path,
) -> Result<i64, String> {
    let seed = Connection::open(seed_path).map_err(|e| e.to_string())?;

    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    let mut added: i64 = 0;

    // Fetch all bundled questions with their metadata. Explanations and
    // subtopics are required by the UI (feedback, weak drills, topic browser),
    // so they must travel with the question into the user database.
    type BundledQuestion = (
        i64,
        String,
        String,
        String,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let bundled: Vec<BundledQuestion> = seed
        .prepare(
            "SELECT q.id, q.stem, q.domain, q.difficulty, COALESCE(q.multi_select, 0),
                    q.content_hash, q.explanation, q.subtopic, q.source
             FROM questions q",
        )
        .map_err(|e| e.to_string())?
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, i64>(4)?,
                r.get::<_, Option<String>>(5)?,
                r.get::<_, Option<String>>(6)?,
                r.get::<_, Option<String>>(7)?,
                r.get::<_, Option<String>>(8)?,
            ))
        })
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    for (
        _seed_id,
        stem,
        domain,
        difficulty,
        multi_select,
        content_hash,
        explanation,
        subtopic,
        source,
    ) in &bundled
    {
        let mut existing_id: Option<i64> = None;
        let mut content_hash_match = false;

        // 1. Match by content_hash if available.
        if let Some(hash) = content_hash {
            if let Ok(Some(id)) = tx
                .query_row(
                    "SELECT id FROM questions WHERE content_hash = ?1",
                    params![hash],
                    |r| r.get(0),
                )
                .optional()
            {
                existing_id = Some(id);
                content_hash_match = true;
            }
        }

        // 2. If no content_hash match, try stem + domain + difficulty where
        //    content_hash is NULL (legacy row without a hash).
        if existing_id.is_none() {
            if let Ok(found) = tx.query_row(
                "SELECT id FROM questions
                 WHERE stem = ?1 AND domain = ?2 AND difficulty = ?3
                   AND content_hash IS NULL
                 LIMIT 1",
                params![stem, domain, difficulty],
                |r| r.get(0),
            ).optional() {
                existing_id = found;
            }
        }

        match existing_id {
            Some(existing) => {
                if content_hash_match {
                    // Content hash matched: check if choices also match.
                    // If choices differ, the legacy hash is stale — clear it
                    // and insert the bundled question as new.
                    let bundled_choices: Vec<(String, i64)> = seed
                        .prepare(
                            "SELECT text, is_correct FROM choices
                             WHERE question_id = ?1 ORDER BY sort_order",
                        )
                        .map_err(|e| e.to_string())?
                        .query_map(params![_seed_id], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                        })
                        .map_err(|e| e.to_string())?
                        .filter_map(|r| r.ok())
                        .collect();

                    let legacy_choices: Vec<(String, i64)> = tx
                        .prepare(
                            "SELECT text, is_correct FROM choices
                             WHERE question_id = ?1 ORDER BY sort_order",
                        )
                        .map_err(|e| e.to_string())?
                        .query_map(params![existing], |r| {
                            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
                        })
                        .map_err(|e| e.to_string())?
                        .filter_map(|r| r.ok())
                        .collect();

                    if bundled_choices == legacy_choices {
                        // Same content: fill in any metadata missing from older
                        // installs (explanation/subtopic/source were not copied
                        // by early versions of this sync).
                        tx.execute(
                            "UPDATE questions SET
                               content_hash = COALESCE(content_hash, ?1),
                               explanation = COALESCE(explanation, ?2),
                               subtopic = COALESCE(subtopic, ?3),
                               source = COALESCE(source, ?4)
                             WHERE id = ?5",
                            params![content_hash, explanation, subtopic, source, existing],
                        )
                        .map_err(|e| e.to_string())?;
                        continue;
                    }

                    // Stale hash: clear it, then insert bundled as new.
                    tx.execute(
                        "UPDATE questions SET content_hash = NULL WHERE id = ?1",
                        params![existing],
                    )
                    .map_err(|e| e.to_string())?;
                    // Fall through to insert below.
                } else {
                    // Matched by stem only: backfill hash and metadata.
                    tx.execute(
                        "UPDATE questions SET
                           content_hash = COALESCE(content_hash, ?1),
                           explanation = COALESCE(explanation, ?2),
                           subtopic = COALESCE(subtopic, ?3),
                           source = COALESCE(source, ?4)
                         WHERE id = ?5",
                        params![content_hash, explanation, subtopic, source, existing],
                    )
                    .map_err(|e| e.to_string())?;
                    continue;
                }
            }
            None => {
                // Insert new question below.
            }
        }

        // Insert new question (reached for None branch or stale-hash branch).
        tx.execute(
            "INSERT INTO questions
               (stem, explanation, domain, subtopic, difficulty, source, multi_select, content_hash)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                stem,
                explanation,
                domain,
                subtopic,
                difficulty,
                source,
                multi_select,
                content_hash
            ],
        )
        .map_err(|e| e.to_string())?;
        let new_id = tx.last_insert_rowid();

        // Copy choices from the bundled DB.
        let choices: Vec<(String, i64, i64)> = seed
            .prepare(
                "SELECT text, is_correct, sort_order FROM choices WHERE question_id = ?1 ORDER BY sort_order",
            )
            .map_err(|e| e.to_string())?
            .query_map(params![_seed_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        for (text, is_correct, sort_order) in choices {
            tx.execute(
                "INSERT INTO choices (question_id, text, is_correct, sort_order) VALUES (?1, ?2, ?3, ?4)",
                params![new_id, text, is_correct, sort_order],
            )
            .map_err(|e| e.to_string())?;
        }

        added += 1;
    }

    // Update question_bank_metadata after all inserts succeed.
    let total_count: i64 = tx
        .query_row("SELECT COUNT(*) FROM questions", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default();

    tx.execute(
        "INSERT OR REPLACE INTO question_bank_metadata (key, value) VALUES ('bank_version', ?1)",
        params![BUNDLED_BANK_VERSION],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT OR REPLACE INTO question_bank_metadata (key, value) VALUES ('schema_version', ?1)",
        params!["1"],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT OR REPLACE INTO question_bank_metadata (key, value) VALUES ('total_active_questions', ?1)",
        params![total_count.to_string()],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT OR REPLACE INTO question_bank_metadata (key, value) VALUES ('generation_timestamp', ?1)",
        params![timestamp],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT OR REPLACE INTO question_bank_metadata (key, value) VALUES ('source_revision', ?1)",
        params![BUNDLED_BANK_VERSION],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT OR REPLACE INTO question_bank_metadata (key, value) VALUES ('content_checksum', ?1)",
        params![BUNDLED_BANK_VERSION],
    )
    .map_err(|e| e.to_string())?;

    // Record the bank version so repeated syncs are idempotent.
    tx.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES ('bank_version', ?1)",
        params![BUNDLED_BANK_VERSION],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    Ok(added)
}

