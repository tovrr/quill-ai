import { describe, expect, it } from "vitest";
import { analyzeArtifactQuality, type BuilderArtifact } from "@/lib/builder/artifacts";
import { paleTitles } from "@/lib/builder/pale-title";

const HERO = '<section class="hero text-white"><div><h1 class="text-5xl">Your Smile</h1><p>Care</p></div></section>';
const page = (css: string, body = HERO) => `<html><head><style>${css}</style></head><body>${body}</body></html>`;

describe("paleTitles", () => {
  it("finds a white title on a background that is surely pale", () => {
    const pale = [
      page(".hero { background: linear-gradient(135deg, #e0f7fa 0%, #b2ebf2 100%); }"),
      page(".hero { background-color: #fff }"),
      page("h1 { font-weight: 700 }"),
      page("section { background: rgb(240, 240, 240) } a:hover { color: red }"),
      page("", '<section class="bg-gradient-to-r from-blue-50 to-white"><h2 style="color: #fff">Your Smile</h2></section>'),
      page("", '<main class="bg-gray-900"><div class="bg-white"><h1 class="text-white">Your Smile</h1></div></main>'),
    ];
    for (const html of pale) expect(paleTitles(html), html).toEqual(["Your Smile"]);
  });

  it("says nothing of a readable title, or when something is not known", () => {
    const kept: Record<string, string> = {
      "a dark background": page(".hero { background: #0b3d91 }"),
      "a dark body": page("body { background: #111 }"),
      "a gradient that ends dark": page(".hero { background: linear-gradient(#e0f7fa, #0b3d91) }"),
      "a gradient in the middle tones": page("", '<div class="bg-gradient-to-r from-blue-400 to-purple-600 text-white"><h1>Hi</h1></div>'),
      "a picture": page(".hero { background: #fff url(x.jpg) }"),
      "a variable": page(".hero { background: var(--brand) }"),
      "a colour of its own": page(".hero { background: #fff } .hero h1 { color: #222 }"),
      "a dark title": page(".hero { background: #fff } h1 { color: #222 }"),
      "a layer drawn by the CSS": page(".hero { background: #fff } .hero::before { content: ''; position: absolute; background: #000 }"),
      "a rule for some screens": page(".hero { background: #222 } @media (min-width: 1px) { .hero { background: #fff } }"),
      "a rule with a parent": page(".hero { background: #fff } .dark .hero { background: #222 }"),
      "a class of the theme": page("", '<section class="bg-brand text-white"><h1>Hi</h1></section>'),
      "a Tailwind class and a rule": page(".hero { background: #fff }", HERO.replace("hero", "hero bg-gray-900")),
      "a shadow": page("h1 { text-shadow: 0 1px 2px #000 }"),
      "a picture behind, before or after": page("", '<section class="text-white"><h1>Hi</h1><img src="x"></section>'),
      "a layer behind": page("", '<section class="text-white"><div class="absolute inset-0 bg-black"></div><h1>Hi</h1></section>'),
      "a layer behind, in the CSS": page(".hero .layer { position: absolute }", '<section class="text-white hero"><h1>Hi</h1><i class="layer"></i></section>'),
      "a title over the page": page(".over { position: absolute }", '<section class="text-white over"><h1>Hi</h1></section>'),
      "a text cut in a gradient": page("", '<h1 class="text-transparent bg-clip-text bg-gradient-to-r from-pink-50 to-white">Hi</h1>'),
      "code in a script": page("", '<script>const a = "<section class=text-white><h1 class=\'text-white\'>Hi</h1>";</script><h1>Hi</h1>'),
      "a comment": page("", '<!-- <h1 class="text-white">Hi</h1> --><h1>Hi</h1>'),
      "no title": page("", '<p class="text-white">Hi</p>'),
    };
    for (const [name, html] of Object.entries(kept)) expect(paleTitles(html), name).toEqual([]);
  });

  it("reads a long or broken page in a short time", () => {
    const long = 200_000;
    for (const part of ["<h1 class='text-white'>a", '<a "', "<!--", "<style>", "{", "<style>a{", "<style>/*", "<b x='", "</a>", "<h1 class=\"", "<style>.a,", "<b></x>", "<style>.a .b.c:d{color:red}"]) {
      const text = part.repeat(long / part.length);
      const start = performance.now();
      paleTitles(text);
      paleTitles(page(text, HERO));
      expect(performance.now() - start, part).toBeLessThan(2_000);
    }
  });
});

describe("analyzeArtifactQuality for a title that cannot be read", () => {
  const quality = (css: string) =>
    analyzeArtifactQuality({
      artifactVersion: "1.0",
      type: "page",
      title: "t",
      payload: { html: page(css).replace("<head>", '<head><meta name="viewport" content="width=device-width">') },
    } as unknown as BuilderArtifact);

  it("asks for a correction of that page only", () => {
    const pale = quality(".hero { background: #e0f7fa }");
    expect(pale.score).toBeLessThan(72);
    expect(pale.issues).toEqual([expect.stringContaining('"Your Smile" is white on a pale background')]);
    const dark = quality(".hero { background: #0b3d91 }");
    expect(dark.issues).toEqual([]);
    expect(dark.score).toBeGreaterThanOrEqual(72);
  });
});
