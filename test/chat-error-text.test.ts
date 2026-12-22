import { expect, it } from "vitest";
import { chatErrorText } from "@/lib/chat/error-text";

it.each([
  ['{"error":"Daily limit reached."}', "Daily limit reached."],
  [" An error occurred. ", "An error occurred."],
  ['{"message":"other"}', '{"message":"other"}'],
  ["{not json", "{not json"],
])("%s is shown as %s", (message, expected) => {
  expect(chatErrorText(message)).toBe(expected);
});
