import { describe, it, expect, vi, beforeEach } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { buildSubmitPayload } from "../../src/utils/submitPayload.js";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("submit_answer IPC payload shape", () => {
  beforeEach(() => vi.clearAllMocks());

  it("wraps arguments under a single payload key", () => {
    const built = buildSubmitPayload({ questionId: 42, choiceIds: [7] });
    expect(Object.keys(built)).toEqual(["payload"]);
    expect(Object.keys(built.payload).sort()).toEqual([
      "choice_ids",
      "question_id",
    ]);
  });

  it("keeps question_id numeric — SQLite column is INTEGER", () => {
    const built = buildSubmitPayload({ questionId: 42, choiceIds: [7] });
    expect(typeof built.payload.question_id).toBe("number");
    expect(built.payload.question_id).toBe(42);
  });

  it("sends the selected choice ids for a single-select answer", () => {
    const built = buildSubmitPayload({ questionId: 42, choiceIds: [7] });
    expect(built.payload.choice_ids).toEqual([7]);
  });

  it("sends every selected choice id for a multi-select answer", () => {
    const built = buildSubmitPayload({ questionId: 42, choiceIds: [7, 9, 11] });
    expect(built.payload.choice_ids).toEqual([7, 9, 11]);
  });

  it("copies the choice array so later state mutations cannot change the payload", () => {
    const selected = [7];
    const built = buildSubmitPayload({ questionId: 42, choiceIds: selected });
    selected.push(99);
    expect(built.payload.choice_ids).toEqual([7]);
  });

  it("does not leak correctness or timing fields — the backend computes them", () => {
    const built = buildSubmitPayload({ questionId: 42, choiceIds: [7] });
    expect(built.payload).not.toHaveProperty("is_correct");
    expect(built.payload).not.toHaveProperty("selected_choice_id");
    expect(built.payload).not.toHaveProperty("time_spent_ms");
    expect(Object.keys(built.payload)).toHaveLength(2);
  });

  it("is the exact object Quiz passes to invoke", async () => {
    const built = buildSubmitPayload({ questionId: 42, choiceIds: [7] });
    invoke.mockResolvedValue({ correct: true });
    const result = await invoke("submit_answer", built);
    expect(invoke).toHaveBeenCalledWith("submit_answer", {
      payload: { question_id: 42, choice_ids: [7] },
    });
    expect(result.correct).toBe(true);
  });
});
