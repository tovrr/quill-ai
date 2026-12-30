import { describe, expect, it } from "vitest";
import { analyzeArtifactQuality, type BuilderArtifact } from "@/lib/builder/artifacts";
import { paleTitles } from "@/lib/builder/pale-title";
import { builderQuality } from "@/lib/chat/two-pass-builder";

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
      page("body { background: #111 } .section { background: #fff } .hero { background: #e0f7fa }", HERO.replace("hero", "hero section")),
      page("::selection { background: #000 } a:hover { color: #000 } :root { --brand: #111; font-size: 16px } .btn[disabled] { color: #000 }"),
      page("@import url('https://fonts.googleapis.com/css2?family=Inter');", `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">${HERO}`),
      HERO,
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
      "two rules, the dark one last in the CSS": page(".section { background: #fff } .hero { background: #0b3d91; color: #fff }", '<section class="hero section"><h1>Hi</h1></section>'),
      "a dark rule that is important": page(".hero { background: #111 !important } .hero { background: #fff }"),
      "a dark picture over a pale colour": page(".hero { background-image: linear-gradient(#111, #222); background-color: #fff }"),
      "a dark root": page(":root { background: #111 }"),
      "a dark page without its tags": `<style>body { background: #111 }</style>${HERO}`,
      "a dark page without its body tag": `<html><style>body { background: #111 }</style>${HERO}</html>`,
      "a dark html tag": `<html class="bg-gray-900">${HERO}</html>`,
      "a colour attribute": `<body bgcolor="#111">${HERO}</body>`,
      "an attribute selector": page("[data-theme] { background: #111 }"),
      "a list of selectors": page(":is(.hero, .top) { background: #111 }"),
      "every element": page("* { background: #111 }"),
      "an applied class": page(".hero { @apply bg-gray-900 }"),
      "an attribute without quotes": page(".hero { background: #111 }", "<section class=hero><h1 class=text-white>Hi</h1></section>"),
      "a rule inside a rule": page(".hero { background: #111; .btn { color: red } }"),
      "a condition inside a rule": page(".hero { @media (min-width: 1px) { background: #111 } }"),
      "an animated background": page("@keyframes night { from { background: #111 } } .hero { animation: night 9s }"),
      "a style sheet elsewhere": page("", `<link rel="stylesheet" href="site.css">${HERO}`),
      "an imported style sheet": page("@import 'site.css';"),
      "a style for some screens": `<style media="screen">.hero { background: #111 }</style>${HERO}`,
      "a colour name of the project": page("", '<section class="bg-primary-50 text-white"><h1>Hi</h1></section>'),
      "a dark letter colour": page("h1 { -webkit-text-fill-color: #111 }"),
      "a tag that is too long": page("", `<section class="text-white" style="color: #fff; ${"--a: 1; ".repeat(400)} background: #111"><h1>Hi</h1></section>`),
      "a rule for when the mouse is away": page(".hero:not(:hover) { background: #111 }"),
      "a last rule that is not closed": page(".hero { background: #111"),
      "a picture in the same grid cell": page(".hero { display: grid } .hero div { grid-area: 1 / 1 } .shade { grid-area: 1 / 1; background: #111 }"),
      "a layer in the same grid cell": page("", '<section class="grid text-white"><div class="col-start-1 row-start-1 bg-black"></div><h1>Hi</h1></section>'),
      "no title": page("", '<p class="text-white">Hi</p>'),
    };
    for (const [name, html] of Object.entries(kept)) expect(paleTitles(html), name).toEqual([]);
  });

  it("reads a long or broken page in a short time", () => {
    const long = 200_000;
    for (const part of ["<h1 class='text-white'>a", '<a "', "<!--", "<style>", "{", "<style>a{", "<style>/*", "<b x='", "</a>", "<h1 class=\"", "<style>.a,", "<b></x>", "<style>.a .b.c:d{color:red}", "<style>.a{color:red;", "<b a=", "<style>a-a.a#a!{color:red}", "<link rel=x "]) {
      const text = part.repeat(long / part.length);
      const start = performance.now();
      paleTitles(text);
      paleTitles(page(text, HERO));
      expect(performance.now() - start, part).toBeLessThan(2_000);
    }
  });
});

describe("the quality of a page whose title cannot be read", () => {
  const artifact = (css: string) =>
    ({
      artifactVersion: 1,
      type: "page",
      title: "t",
      payload: { html: page(css).replace("<head>", '<head><meta name="viewport" content="width=device-width">') },
    }) as BuilderArtifact;
  const pale = artifact(".hero { background: #e0f7fa }");
  const dark = artifact(".hero { background: #0b3d91 }");

  it("asks the builder for a correction of that page only, whatever the threshold", () => {
    for (const threshold of [72, 40]) {
      const quality = builderQuality(pale, threshold);
      expect(quality.score).toBeLessThan(threshold);
      expect(quality.issues).toEqual([expect.stringContaining('"Your Smile" is white on a pale background')]);
      expect(builderQuality(dark, threshold)).toEqual(analyzeArtifactQuality(dark));
    }
    // Another fault puts both below the threshold: the readable one still scores more.
    const faulty = (one: BuilderArtifact) => ({ ...one, payload: { html: (one.payload as { html: string }).html.replace(/<meta[^>]*>/, "").replace(/h1/g, "h2") } }) as BuilderArtifact;
    expect(builderQuality(faulty(dark), 72).score).toBeLessThan(72);
    expect(builderQuality(faulty(pale), 72).score).toBeLessThan(builderQuality(faulty(dark), 72).score);
    // 0 turns the retry off.
    expect(builderQuality(pale, 0).score).toBe(0);
  });

  it("changes nothing to what the Canvas shows of a saved page", () => {
    expect(analyzeArtifactQuality(pale)).toEqual(analyzeArtifactQuality(dark));
  });
});
