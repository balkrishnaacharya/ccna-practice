// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Exam from "../../src/pages/Exam.jsx";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { invoke } from "@tauri-apps/api/core";

const questions = [1, 2, 3].map((id) => ({
  id,
  stem: `Question ${id}?`,
  domain: "ip_routing",
  difficulty: "medium",
  multi_select: false,
  subtopic: "OSPF",
  accuracy: 0,
  attempts: 0,
  choices: [
    { id: id * 10 + 1, text: "Link-state" },
    { id: id * 10 + 2, text: "Distance-vector" },
  ],
}));

const review = (id, correct, explanation) => ({
  question_id: id,
  stem: questionStem(id),
  domain: "ip_routing",
  subtopic: "OSPF",
  explanation,
  user_choice_ids: [correct ? id * 10 + 1 : id * 10 + 2],
  correct_choice_ids: [id * 10 + 1],
  choices: [
    { id: id * 10 + 1, text: "Link-state", is_correct: true },
    { id: id * 10 + 2, text: "Distance-vector", is_correct: false },
  ],
  is_correct: correct,
});

function questionStem(id) {
  return { 1: "What is OSPF?", 2: "What is a DR?", 3: "What is an ABR?" }[id];
}

const examResult = {
  session_id: 1,
  total_questions: 3,
  score: 2,
  percentage: 66.7,
  scaled_score: 767,
  passed: false,
  time_spent_seconds: 120,
  domain_scores: [
    { domain: "ip_routing", total: 3, correct: 2, percentage: 66.7 },
  ],
  reviews: [
    review(1, true, "OSPF is a link-state protocol"),
    review(2, false, "The DR is elected on broadcast networks"),
    review(3, true, "An ABR connects areas"),
  ],
};

function renderExam() {
  return render(
    React.createElement(
      MemoryRouter,
      { initialEntries: [{ pathname: "/exam", state: { started: true } }] },
      React.createElement(Exam, { reportExamProgress: () => {} })
    )
  );
}

describe("Exam session review rendering", () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.clearAllMocks();
    invoke.mockImplementation((command) => {
      if (command === "get_exam_questions") return Promise.resolve(questions);
      if (command === "submit_exam") return Promise.resolve(examResult);
      if (command === "clear_exam_draft") return Promise.resolve();
      if (command === "save_exam_draft") return Promise.resolve();
      return Promise.resolve(null);
    });
  });

  async function finishExam(user) {
    await user.click(await screen.findByText("Next Question"));
    await screen.findByText("Question 2?");
    await user.click(await screen.findByText("Next Question"));
    await screen.findByText("Question 3?");
    await user.click(await screen.findByText("Finish Exam"));
    await user.click(await screen.findByText("Submit Exam"));
  }

  it("renders one card per reviewed question", async () => {
    const user = userEvent.setup();
    renderExam();
    await finishExam(user);

    await waitFor(() => {
      expect(screen.getByText("What is OSPF?")).toBeTruthy();
      expect(screen.getByText("What is a DR?")).toBeTruthy();
      expect(screen.getByText("What is an ABR?")).toBeTruthy();
    });
    expect(screen.getAllByText(/Correct|Incorrect/).length).toBeGreaterThanOrEqual(3);
  });

  it("shows the score and correct-answer indicators", async () => {
    const user = userEvent.setup();
    renderExam();
    await finishExam(user);

    await waitFor(() => expect(screen.getByText("Result: FAIL")).toBeTruthy());
    expect(screen.getAllByText(/2 \/ 3/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("✓ Correct").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText("✗ Your Pick").length).toBe(1);
  });

  it("renders explanations from the session detail", async () => {
    const user = userEvent.setup();
    renderExam();
    await finishExam(user);

    await waitFor(() => {
      expect(screen.getByText("OSPF is a link-state protocol")).toBeTruthy();
      expect(screen.getByText("The DR is elected on broadcast networks")).toBeTruthy();
      expect(screen.getByText("An ABR connects areas")).toBeTruthy();
    });
  });

  it("marks the wrong answer red and the right answer green in review", async () => {
    const user = userEvent.setup();
    renderExam();
    await finishExam(user);

    await waitFor(() => expect(screen.getByText("What is a DR?")).toBeTruthy());
    const wrongPick = screen.getByText("✗ Your Pick");
    expect(wrongPick.className).toContain("heart");
    const correctLabels = screen.getAllByText("✓ Correct");
    expect(correctLabels.some((el) => el.className.includes("sage"))).toBe(true);
  });
});
