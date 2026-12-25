import { describe, expect, it } from "vitest";
import { CHAT_INCOMPLETE_TEXT } from "@/lib/agent/incomplete-answer";
import { NO_TURN, answerEnded, answerStopped, endOfAnswer, isErrorShown, isWholeAnswer, questionSent } from "@/lib/chat/answer-turn";

const question = { role: "user", hasContent: true };
const emptyAnswer = { role: "assistant", hasContent: false };
const answer = { role: "assistant", hasContent: true };

describe("an answer stopped on purpose", () => {
  it("shows no error, whether its empty bubble is there or not", () => {
    expect(endOfAnswer(answerStopped(), question)).toBe("keep");
    expect(endOfAnswer(answerStopped(), emptyAnswer)).toBe("remove-empty-answer");
    expect(isErrorShown(answerStopped())).toBe(false);
  });

  it("keeps the words already received", () => {
    expect(endOfAnswer(answerStopped(), answer)).toBe("keep");
  });

  it("does not hide the errors of the next question", () => {
    let turn = questionSent(1);
    turn = answerStopped();
    turn = answerEnded(turn);
    expect(isErrorShown(turn)).toBe(false);
    turn = questionSent(2);
    expect(isErrorShown(turn)).toBe(true);
    expect(endOfAnswer(turn, question)).toBe("say-not-received");
    expect(endOfAnswer(turn, emptyAnswer)).toBe("say-not-completed");
  });
});

describe("an answer that was not stopped", () => {
  it("says when nothing came, once", () => {
    const turn = questionSent(1);
    expect(endOfAnswer(turn, question)).toBe("say-not-received");
    expect(endOfAnswer(answerEnded(turn), question)).toBe("keep");
    expect(endOfAnswer(turn, emptyAnswer)).toBe("say-not-completed");
    expect(endOfAnswer(turn, answer)).toBe("keep");
  });

  it("leaves a conversation just opened alone", () => {
    expect(endOfAnswer(NO_TURN, question)).toBe("keep");
    expect(endOfAnswer(NO_TURN, answer)).toBe("keep");
    expect(isErrorShown(NO_TURN)).toBe(true);
  });
});

describe("a whole answer", () => {
  const end = { isAbort: false, isError: false, isDisconnect: false, finishReason: "stop" };
  const message = (...texts: string[]) => ({
    id: "a",
    role: "assistant" as const,
    parts: texts.map((text) => ({ type: "text" as const, text })),
  });

  it("ended by itself, with something in it", () => {
    expect(isWholeAnswer(end, message("Hello"))).toBe(true);
    expect(isWholeAnswer(end, message())).toBe(false);
  });

  it("was not stopped, failed or cut on the way", () => {
    expect(isWholeAnswer({ ...end, isAbort: true }, message("Hel"))).toBe(false);
    expect(isWholeAnswer({ ...end, isError: true }, message("Hel"))).toBe(false);
    expect(isWholeAnswer({ ...end, isError: true, isDisconnect: true }, message("Hel"))).toBe(false);
    expect(isWholeAnswer({ ...end, finishReason: undefined }, message("Hel"))).toBe(false);
  });

  it("was not ended by a limit, even when the server closes it with a stop", () => {
    expect(isWholeAnswer({ ...end, finishReason: "length" }, message("Hel"))).toBe(false);
    expect(isWholeAnswer(end, message("Hel", CHAT_INCOMPLETE_TEXT.length))).toBe(false);
  });
});
