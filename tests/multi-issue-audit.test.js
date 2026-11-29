import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

test("Quiz highlights the correct answer after a wrong submission", () => {
  const src = read("../src/pages/Quiz.jsx");
  assert.ok(src.includes("correct_choice_ids"), "feedback choices are consulted");
  assert.ok(src.includes("isCorrectChoice"), "correct choice is derived");
  assert.ok(src.includes("isWrongPick"), "incorrect pick is derived");
  assert.ok(src.includes("border-sage"), "correct answer styled");
  assert.ok(src.includes("border-heart"), "wrong pick styled");
  assert.ok(src.includes("Your pick"), "wrong pick labelled");
});

test("Bundled bank sync copies explanation, subtopic and source", () => {
  const src = read("../src-tauri/src/db.rs");
  assert.ok(src.includes("q.explanation, q.subtopic, q.source"), "seed query reads metadata");
  assert.ok(src.includes("explanation = COALESCE(explanation, ?2)"), "existing rows are backfilled");
  assert.ok(
    src.includes("(stem, explanation, domain, subtopic, difficulty, source, multi_select, content_hash)"),
    "new rows include metadata",
  );
});

test("Feedback shows the correct answer text and explanation with a heading", () => {
  const src = read("../src/pages/Quiz.jsx");
  assert.ok(src.includes("Correct answer"), "correct answer block present");
  assert.ok(src.includes("Why it's incorrect"), "explanation heading present");
  assert.ok(
    src.includes("feedback.correct_choice_ids?.includes(c.id)"),
    "correct answer text derived from feedback",
  );
  assert.ok(src.includes("scrollIntoView"), "feedback is brought into view");
});

test("Mobile drawer respects the Android status bar safe area", () => {
  const src = read("../src/components/layout/AppShell.jsx");
  const start = src.indexOf("fixed inset-0 z-50");
  const drawer = src.slice(start, src.indexOf("SidebarProvider", start));
  assert.ok(drawer.includes('paddingTop: "var(--safe-top)"'), "drawer offset from status bar");
});

test("Dashboard never recommends the Uncategorized stats bucket", () => {
  const src = read("../src/pages/Dashboard.jsx");
  assert.ok(
    src.includes('s.subtopic !== "Uncategorized"'),
    "unnamed bucket filtered from focus",
  );
});

test("Random question selection excludes the most recently answered question", () => {
  const src = read("../src-tauri/src/commands/practice.rs");
  assert.ok(
    src.includes("ORDER BY answered_at DESC, id DESC LIMIT 1"),
    "last answer is queried for repeat prevention",
  );
  assert.ok(src.includes("id != COALESCE(("), "last question excluded");
});

test("Fresh users get guidance instead of an empty review state", () => {
  const dash = read("../src/pages/Dashboard.jsx");
  const quiz = read("../src/pages/Quiz.jsx");
  assert.ok(dash.includes("Nothing is due yet"), "empty review hint present");
  assert.ok(dash.includes('reviewDue > 0 ?'), "button adapts to empty queue");
  assert.ok(quiz.includes("until a review queue builds up"), "review mode explained");
  assert.ok(quiz.includes("until you have some history"), "weak mode explained");
});

test("Settings surfaces notification command errors", () => {
  const src = read("../src/pages/Settings.jsx");
  assert.ok(src.includes("notifError"), "hook error is consumed");
  assert.ok(src.includes("Notification error:"), "error is shown to the user");
});
