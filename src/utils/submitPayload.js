/**
 * Build the exact IPC payload expected by the Rust `submit_answer` command.
 * Kept pure so its shape can be verified without rendering the Quiz component.
 */
export function buildSubmitPayload({ questionId, choiceIds }) {
  return {
    payload: {
      question_id: questionId,
      choice_ids: [...choiceIds],
    },
  };
}
