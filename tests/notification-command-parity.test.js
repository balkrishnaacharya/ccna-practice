import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("notification commands are renamed to the names the frontend invokes", () => {
  const rust = read("../src-tauri/src/notifications.rs");
  const hook = read("../src/hooks/useNotifications.js");
  const history = read("../src/components/NotificationHistory.jsx");

  const expected = [
    "get_notification_settings",
    "update_notification_setting",
    "send_in_app_notification",
    "get_notification_history",
    "check_reminder_status",
    "dismiss_notification_event",
  ];

  for (const name of expected) {
    assert.ok(
      rust.includes(`#[tauri::command(rename = "${name}")]`),
      `${name} must be renamed on the Rust command`,
    );
    assert.ok(
      hook.includes(`invoke("${name}"`) || history.includes(`invoke("${name}"`),
      `${name} must be invoked by the frontend`,
    );
  }
  assert.ok(
    !rust.includes("#[tauri::command]\npub fn get_notification_settings_cmd"),
    "unrenamed commands would silently fail at runtime",
  );
});

test("Settings exposes OS notification permission status and a grant action", () => {
  const settings = read("../src/pages/Settings.jsx");
  const hook = read("../src/hooks/useNotifications.js");
  assert.ok(settings.includes("System notification permission"), "permission section present");
  assert.ok(settings.includes("requestNotificationPermission"), "grant action wired");
  assert.ok(hook.includes("isPermissionGranted"), "permission is actually checked");
  assert.ok(hook.includes("requestPermission"), "permission can be requested");
});
