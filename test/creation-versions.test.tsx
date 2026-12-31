import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { LocaleProvider } from "@/components/LocaleProvider";
import { CanvasVersionMenu, OldVersionNotice } from "@/components/agent/CanvasVersions";
import { RealMessageBubble } from "@/components/agent/RealMessageBubble";
import { FR } from "@/lib/i18n/fr";
import { chatCreations, lastCreation, versionOfMessage, versionOfText } from "@/lib/builder/creation-versions";

const creation = (type: string, title: string | undefined, body: string) =>
  `<quill-artifact>\n${JSON.stringify({
    artifactVersion: 1,
    artifact: { type, title, payload: type === "page" ? { html: `<!DOCTYPE html><html><body>${body}</body></html>` } : { markdown: body } },
  })}\n</quill-artifact>`;
const message = (id: string, text: string, role: "assistant" | "user" = "assistant") =>
  ({ id, role, parts: [{ type: "text", text }] }) as UIMessage;
const textOf = ({ parts }: UIMessage) => parts.map((part) => (part.type === "text" ? part.text : "")).join("");
const read = (...messages: UIMessage[]) => chatCreations(messages, textOf);
const render = (node: ReactNode, locale: "en" | "fr" = "fr") => renderToStaticMarkup(<LocaleProvider messages={locale === "fr" ? FR : null}>{node}</LocaleProvider>);

const v1 = message("a1", creation("page", "Bakery", "one"));
const v2 = message("a2", creation("page", " Bakery ", "two"));
const v3 = message("a3", creation("page", "Bakery", "three"));

describe("chatCreations", () => {
  it("puts the same type and title together, with other answers between them", () => {
    const creations = read(message("u1", "Make a page", "user"), v1, message("a9", "Sure, which colour?"), message("b1", creation("page", "Order form", "x")), v2);
    expect(creations.map(({ title, versions }) => [title, versions.map(({ messageId }) => messageId)])).toEqual([
      ["Bakery", ["a1", "a2"]],
      ["Order form", ["b1"]],
    ]);
  });

  it("keeps apart another title, another type and creations without a title", () => {
    expect(
      read(v1, message("b", creation("page", "Bakery 2", "x")), message("c", creation("document", "Bakery", "x")), message("d", creation("page", undefined, "x")), message("e", creation("page", undefined, "y"))),
    ).toHaveLength(5);
  });

  it("never reads a creation that the user pasted", () => {
    expect(read(message("u", creation("page", "Bakery", "x"), "user"))).toEqual([]);
  });

  it("finds a version by its answer and by its text, the latest when two are the same", () => {
    const creations = read(v1, v2, message("a4", textOf(v1)));
    expect(versionOfMessage(creations, "a1")).toMatchObject({ number: 1, isLatest: false });
    expect(versionOfText(creations, textOf(v2))).toMatchObject({ number: 2, isLatest: false });
    expect(versionOfText(creations, textOf(v1))).toMatchObject({ number: 3, isLatest: true });
    expect(versionOfText(creations, "hello")).toBeNull();
  });
});

describe("the card of a creation in the chat", () => {
  const card = (props: object) => render(<RealMessageBubble message={v1} onOpenCanvasFromMessage={() => {}} {...props} />);

  it("is one line for an older version, which still opens", () => {
    const html = card({ version: 1, isOldVersion: true });
    expect(html).toContain("Voir Bakery, Version 1");
    expect(html).not.toContain("Ouvrir cette création");
  });

  it("is the card for the latest version, with its number", () => {
    const html = card({ version: 3, isOldVersion: false });
    expect(html).toContain("Ouvrir cette création");
    expect(html).toMatch(/Page · <\/span>Version 3/);
  });

  it("has no number when there is one version", () => {
    expect(card({ isOldVersion: false })).not.toContain("Version");
  });
});

describe("the versions in the Canvas", () => {
  const creations = read(v1, v2, v3);
  const place = (id: string, all = creations) => versionOfMessage(all, id)!;

  it("shows the version that is open", () => {
    expect(render(<CanvasVersionMenu creations={creations} open={place("a2")} onOpen={() => {}} />)).toContain("Version 2 sur 3");
  });

  it("shows no menu when there is nothing else to open", () => {
    const one = read(v1);
    expect(render(<CanvasVersionMenu creations={one} open={place("a1", one)} onOpen={() => {}} />)).toBe("");
  });

  it("warns on an older version only", () => {
    expect(render(<OldVersionNotice creations={creations} open={place("a1")} onOpen={() => {}} />)).toContain("partent de la version 3");
    expect(render(<OldVersionNotice creations={creations} open={place("a3")} onOpen={() => {}} />)).toBe("");
  });

  const form = message("b1", creation("page", "Order form", "x"));

  it.each(["a1", "a2"])("names the last creation when another one is open, whatever its version: %s", (id) => {
    const all = read(v1, v2, form);
    const html = render(<OldVersionNotice creations={all} open={place(id, all)} onOpen={() => {}} />);
    expect(html).toContain("«\u00a0Order form\u00a0»");
    expect(html).toContain("Ouvrir la dernière création");
    expect(html).not.toContain("partent de la version");
    expect(render(<OldVersionNotice creations={all} open={place("b1", all)} onOpen={() => {}} />)).toBe("");
  });

  it("takes the creation written last, not the one that began last", () => {
    const all = read(v1, form, v2);
    expect(lastCreation(all)?.title).toBe("Bakery");
    expect(render(<OldVersionNotice creations={all} open={place("a2", all)} onOpen={() => {}} />)).toBe("");
    expect(render(<OldVersionNotice creations={all} open={place("a1", all)} onOpen={() => {}} />)).toContain("partent de la version 2");
    expect(render(<OldVersionNotice creations={all} open={place("b1", all)} onOpen={() => {}} />)).toContain("«\u00a0Bakery\u00a0»");
  });
});
