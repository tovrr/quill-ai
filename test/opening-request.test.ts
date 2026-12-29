import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clearOpeningRequest } from "@/lib/chat/opening-request";

const after = (address: string) => {
  const url = new URL(address, "https://nirlo.app");
  return [clearOpeningRequest(url), url.pathname + url.search];
};

describe("the address after the first message", () => {
  it("no longer holds the request already sent, and keeps the rest", () => {
    expect(after("/agent?draft=Create+a+page.&chat=c1")).toEqual([true, "/agent?chat=c1"]);
    expect(after("/agent?q=Hello&hf=h1&draft=Hi&killer=k1&chat=c1")).toEqual([true, "/agent?killer=k1&chat=c1"]);
  });

  it("stays as it is when it asks for nothing", () => {
    expect(after("/agent?chat=c1&share=1")).toEqual([false, "/agent?chat=c1&share=1"]);
  });

  it("is cleaned by the chat page", () => {
    expect(readFileSync("src/app/agent/page.tsx", "utf8")).toContain("if (clearOpeningRequest(url)) shouldReplace = true;");
  });
});
