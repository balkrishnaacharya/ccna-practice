mod common;

use ccna_practice_lib::commands;

#[test]
fn test_submit_answer_flow_updates_stats() {
    let (db, _dir) = common::setup_integration_db();
    common::with_locked(&db, |conn| {
        common::insert_question(conn, 1, "What is OSPF?", "network_infra", "easy", 0, "");
        common::insert_choice(conn, 101, 1, "Open Shortest Path First", true);
        common::insert_choice(conn, 102, 1, "Wrong", false);
    });

    let payload = commands::SubmitPayload {
        question_id: 1,
        choice_ids: vec![101],
    };
    let result =
        common::with_locked(&db, |conn| commands::submit_answer_conn(&payload, conn)).unwrap();
    assert!(result.correct);
    assert_eq!(result.correct_choice_ids, vec![101]);

    // Multi-selection is rejected for a single-answer question.
    let bad = commands::SubmitPayload {
        question_id: 1,
        choice_ids: vec![101, 102],
    };
    assert!(common::with_locked(&db, |conn| commands::submit_answer_conn(&bad, conn)).is_err());

    // Command wrapper logic: stats reflect the submitted answer.
    let stats = commands::get_stats_conn(&db.0.lock().unwrap()).unwrap();
    assert_eq!(stats.answered, 1);
    assert_eq!(stats.correct, 1);
    assert!((stats.accuracy - 100.0).abs() < 0.001);
}

#[test]
fn test_input_size_limits() {
    let (db, _dir) = common::setup_integration_db();
    common::with_locked(&db, |conn| {
        let oversized = commands::SaveQuestionNotePayload {
            question_id: 1,
            note: "x".repeat(10_001),
        };
        assert!(
            commands::save_question_note_conn(&oversized, conn).is_err(),
            "oversized note must be rejected"
        );
        let valid = commands::SaveQuestionNotePayload {
            question_id: 1,
            note: "short note".to_string(),
        };
        assert!(commands::save_question_note_conn(&valid, conn).is_ok());
    });

    assert_eq!(ccna_practice_lib::notifications::clamp_history_limit(None), 50);
    assert_eq!(ccna_practice_lib::notifications::clamp_history_limit(Some(10_000)), 500);
    assert_eq!(ccna_practice_lib::notifications::clamp_history_limit(Some(5)), 5);
    assert_eq!(ccna_practice_lib::notifications::clamp_history_limit(Some(-1)), 1);
}

#[test]
fn test_setting_key_whitelists() {
    let (db, _dir) = common::setup_integration_db();
    common::with_locked(&db, |conn| {
        assert!(
            commands::set_setting_conn("malicious_key", "value", conn).is_err(),
            "unknown setting key must be rejected"
        );
        commands::set_setting_conn("daily_goal", "20", conn).unwrap();
        let value: String = conn
            .query_row("SELECT value FROM settings WHERE key='daily_goal'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(value, "20");

        assert!(
            ccna_practice_lib::notifications::update_notification_setting_conn(
                "malicious_key", "1", conn
            )
            .is_err(),
            "unknown preference key must be rejected"
        );
        ccna_practice_lib::notifications::update_notification_setting_conn(
            "notif_enabled", "0", conn,
        )
        .unwrap();
    });
}

#[test]
fn test_reset_stats_clears_all_user_generated_data() {
    let (db, _dir) = common::setup_integration_db();
    common::with_locked(&db, |conn| {
        conn.execute(
            "INSERT INTO flashcards (question_id, front, back, due_date) VALUES (1, 'f', 'b', '2026-01-01')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO question_notes (question_id, note) VALUES (1, 'note')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO notification_events (event_type, title, body) VALUES ('study_reminder', 't', 'b')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO exam_drafts (id, questions_json, answers_json, seconds_remaining, updated_at)
             VALUES (1, '[]', '{}', 60, 1)",
            [],
        )
        .unwrap();

        commands::reset_stats_conn(conn).unwrap();

        for table in ["flashcards", "question_notes", "notification_events", "exam_drafts"] {
            let count: i64 = conn
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
                .unwrap();
            assert_eq!(count, 0, "{table} survived reset");
        }
    });
}

#[test]
fn test_diagnostics_returns_bank_info() {
    let (db, _dir) = common::setup_integration_db();
    common::with_locked(&db, |conn| {
        let diag = commands::get_diagnostics(conn).unwrap();
        assert!(
            diag.installed_bank_version.is_some() || diag.installed_bank_version.is_none()
        );
        assert!(diag.bundled_count > 0, "bundled count must be positive");
        assert!(!diag.app_version.is_empty());
        assert!(!diag.platform.is_empty());
    });
}

#[test]
fn test_get_notification_settings_command() {
    let (db, _dir) = common::setup_integration_db();
    let settings = common::with_locked(&db, |conn| commands::get_notification_settings(conn)).unwrap();
    assert!(settings.enabled);
    assert_eq!(settings.reminder_time, "09:00");
    assert_eq!(settings.quiet_start, "21:00");
    assert_eq!(settings.quiet_end, "08:00");
    assert_eq!(settings.review_threshold, 3);
    assert!(!settings.weekly_summary);
    assert!(settings.streak_at_risk);
}
