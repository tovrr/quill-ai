import { describe, expect, it } from "vitest";
import { withReadableText } from "@/lib/builder/page-contrast";

const SCRIPT = '<script id="nirlo-readable-text">';

describe("withReadableText", () => {
  it("adds the script at the end of the body, once", () => {
    const html = withReadableText('<html><body><script>"</body>"</script><p>İ</p></BODY></html>');
    expect(html).toMatch(/<p>İ<\/p><script id="nirlo-readable-text">[\s\S]*<\/script><\/BODY><\/html>$/);
    expect(withReadableText(html)).toBe(html);
  });

  it("adds it to a page without a body tag, and leaves an empty one", () => {
    expect(withReadableText("<p>Hi</p>").startsWith(`<p>Hi</p>${SCRIPT}`)).toBe(true);
    expect(withReadableText(" ")).toBe(" ");
  });

  it("is a script without syntax error, and does nothing where nothing can be measured", () => {
    const code = withReadableText("<p></p>").split(SCRIPT)[1].replace("</script>", "");
    const document = { createElement: () => ({ getContext: () => null }) };
    expect(() => new Function("document", code)(document)).not.toThrow();
  });

  type Css = Partial<Record<"color" | "backgroundColor" | "backgroundImage" | "position" | "textShadow" | "filter", string>>;
  type Node = { css: Css; marked: boolean; parentElement: Node | null; children: Node[]; [key: string]: unknown };

  /** Just enough of a page to run the script: each element has its own style, and fills its parent. */
  const node = (css: Css, children: Node[] = [], tag = "div"): Node => {
    const self: Node = {
      css,
      tag,
      children,
      marked: false,
      parentElement: null,
      isConnected: true,
      textContent: "text",
      contains: (other: Node) => other === self || children.some((child) => (child.contains as (n: Node) => boolean)(other)),
      closest: () => (["a", "button"].includes(self.parentElement?.tag as string) ? {} : null),
      querySelector: () => null,
      getClientRects: () => [1],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 9, bottom: 9, width: 9, height: 9 }),
      setAttribute: () => void (self.marked = true),
      toggleAttribute: (_: string, on: boolean) => void (self.marked = on),
    };
    for (const child of children) child.parentElement = self;
    return self;
  };
  const all = (from: Node): Node[] => [from, ...from.children.flatMap(all)];

  const run = (body: Node, moving: Node[] = []) => {
    const code = withReadableText("<p></p>").split(SCRIPT)[1].replace("</script>", "");
    const styles: unknown[] = [];
    const timers: (() => void)[] = [];
    const listeners = new Map<string, () => void>();
    const pen = {
      fillStyle: "",
      clearRect: () => {},
      fillRect: () => {},
      getImageData: () => {
        const [red, green, blue, alpha = 1] = (pen.fillStyle.match(/[\d.]+/g) ?? []).map(Number);
        return { data: [red, green, blue, alpha * 255] };
      },
    };
    const document = {
      body,
      documentElement: null,
      readyState: "complete",
      head: { appendChild: (style: unknown) => styles.push(style) },
      createElement: () => ({ getContext: () => pen }),
      getAnimations: () => moving.map((target) => ({ playState: "running", effect: { target } })),
    };
    body.querySelectorAll = () => all(body).filter((one) => /^(h1|p)$/.test(one.tag as string));
    const computed = (one: Node, pseudo?: string) =>
      pseudo
        ? { content: "none" }
        : {
            mixBlendMode: "normal", filter: "none", backgroundImage: "none", backgroundColor: "rgba(0, 0, 0, 0)", position: "static",
            textShadow: "none", color: "rgb(255, 255, 255)", webkitTextFillColor: one.css.color ?? "rgb(255, 255, 255)", ...one.css,
          };
    new Function("document", "getComputedStyle", "setTimeout", "addEventListener", code)(
      document, computed, (callback: () => void) => timers.push(callback), (name: string, callback: () => void) => listeners.set(name, callback),
    );
    const later = () => timers.splice(0).forEach((callback) => callback());
    return { styles, listeners, later };
  };
  const PALE = "rgb(224, 247, 250)";
  const DARK = "rgb(17, 24, 39)";

  it("darkens a white title on a pale background or gradient, and on the white page itself", () => {
    for (const css of [{ backgroundColor: PALE }, { backgroundImage: `linear-gradient(${PALE}, rgb(178, 235, 242))` }, {}]) {
      const title = node({}, [], "h1");
      expect(run(node(css, [title])).styles).toHaveLength(1);
      expect(title.marked).toBe(true);
    }
  });

  it("leaves every other text, and adds nothing to the page", () => {
    const kept: [string, Css, Css][] = [
      ["a dark background", { backgroundColor: DARK }, {}],
      ["a dark text", { backgroundColor: PALE }, { color: DARK }],
      ["a gradient that ends dark", { backgroundImage: `linear-gradient(${PALE}, ${DARK})` }, {}],
      ["a picture", { backgroundImage: "url(x.png)" }, {}],
      ["an overlay", { backgroundImage: "linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5))" }, {}],
      ["a transparent layer", { backgroundColor: "rgba(0, 0, 0, 0.4)" }, {}],
      ["a text over the page", { position: "absolute" }, {}],
      ["a shadow", { backgroundColor: PALE }, { textShadow: "0 1px 2px black" }],
    ];
    for (const [name, css, text] of kept) {
      const title = node(text, [], "h1");
      const { styles, listeners } = run(node(css, [title]));
      expect([title.marked, styles.length, listeners.size], name).toEqual([false, 0, 0]);
    }
    const link = node({}, [], "p");
    expect(run(node({ backgroundColor: PALE }, [node({}, [link], "a")])).styles).toHaveLength(0);
    // Something else lies over the same place.
    expect(run(node({ backgroundColor: PALE }, [node({ backgroundColor: DARK }), node({}, [], "h1")])).styles).toHaveLength(0);
  });

  it("waits for the end of an animation, and stops after 300 texts", () => {
    const title = node({}, [], "h1");
    const moving = [title];
    const { later } = run(node({ backgroundColor: PALE }, [title]), moving);
    expect(title.marked).toBe(false);
    moving.pop();
    later();
    expect(title.marked).toBe(true);

    const texts = Array.from({ length: 400 }, () => node({}, [], "p"));
    run(node({ backgroundColor: PALE }, texts.map((text) => node({ backgroundColor: PALE }, [text]))));
    expect(texts[300].marked).toBe(false);
  });

  it("gives the text its colour back while its background is dark, once nothing moves", () => {
    const title = node({}, [], "h1");
    const card = node({ backgroundColor: PALE }, [title]);
    const moving: Node[] = [];
    const { later, listeners } = run(card, moving);
    later();
    const point = (color: string) => {
      card.css.backgroundColor = color;
      listeners.get("pointerover")?.();
      later();
      return title.marked;
    };
    moving.push(card);
    expect(point("rgb(120, 130, 140)")).toBe(true);
    moving.pop();
    expect([point(DARK), point(PALE), point("rgba(0, 0, 0, 0.5)")]).toEqual([false, true, false]);
  });
});
