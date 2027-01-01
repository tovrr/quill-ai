import { readableOn } from "@/lib/themes/colors";
import { document, faq, footer, nav, photo, type Site } from "@/lib/themes/parts";

export function auberge(site: Site): string {
  const { l, name, city, phone, accent, onAccent, callHref, hours, place, when, where, toFill } = site;
  const menu: [string, string[]][] = [
    [l("Starters", "Entrées"), [l("Your starter of the moment", "Votre entrée du moment"), l("Your soup", "Votre soupe"), l("Your cold starter", "Votre entrée froide")]],
    [l("Mains", "Plats"), [l("Your dish of the day", "Votre plat du jour"), l("Your meat dish", "Votre plat de viande"), l("Your vegetarian dish", "Votre plat végétarien")]],
    [l("Desserts", "Desserts"), [l("Your homemade dessert", "Votre dessert maison"), l("Your ice cream", "Votre glace"), l("Your coffee with sweets", "Votre café gourmand")]],
  ];
  return document(site, {
    trade: l(`restaurant in ${city}`, `restaurant à ${city}`),
    fonts: "family=Karla:wght@400;600&amp;family=Young+Serif",
    css: `
body { --line: #56443f; background: #211719; color: #f6ede4; font-family: Karla, sans-serif; font-size: 18px; }
h1, h2, h3, .phone { font-family: "Young Serif", serif; font-weight: 400; }
h1 { font-size: clamp(50px, 12vw, 170px); line-height: 0.98; letter-spacing: -0.02em; }
h2 { font-size: clamp(30px, 4.4vw, 58px); line-height: 1.08; }
.button { border-radius: 26px; background: ${accent}; color: ${onAccent}; }
.hero { display: flex; flex-direction: column; align-items: center; gap: clamp(20px, 3vw, 36px); padding-block: 0 clamp(40px, 6vw, 80px); text-align: center; }
.hero img { aspect-ratio: 16 / 9; max-height: 640px; border-radius: 4px; object-position: 50% 70%; }
.hero p { max-width: 36ch; font-size: 20px; }
#menu { border-top: 1px solid var(--line); }
.menu { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 32px 40px; margin-top: 28px; }
.menu h3 { margin-bottom: 10px; color: ${readableOn(accent, "#211719")}; font-size: 26px; }
.menu li { display: flex; align-items: baseline; gap: 10px; padding: 9px 0; list-style: none; }
.menu li::after { content: "${l("Price", "Prix")}"; order: 3; color: #cdbfb3; font-size: 15px; }
.menu i { order: 2; flex: 1; border-bottom: 1px dotted #a8978b; }
.plates { display: grid; grid-template-columns: repeat(3, 1fr); }
.plates img { aspect-ratio: 3 / 4; }
.plates img:nth-child(2) { object-position: 20% 50%; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: clamp(12px, 2vw, 24px); }
.grid img { aspect-ratio: 4 / 5; border-radius: 4px; object-position: 50% 70%; }
#contact { --line: #d3c3b5; background: #f6ede4; color: #211719; }
.phone { font-size: 28px; }
footer { color: #cdbfb3; }`,
    body: `
<header class="bar"><span>${city}</span>${nav([["menu", l("The menu", "La carte")], ["house", l("The house", "La maison")], ["contact", l("Find us", "Nous trouver")]])}<a class="phone" style="font: inherit" href="${callHref}">${phone}</a></header>
<div class="hero wrap">
  <h1>${name}</h1>
  ${photo("auberge-hero", l("Bright room with laid tables, string lights and arches", "Salle claire avec tables dressées, guirlandes et arches"), "", true)}
  <p>${l("Home cooking, a short menu. Shall we keep a table for you?", "Une cuisine faite maison, une carte courte. On vous garde une table&nbsp;?")}</p>
  <a class="button" href="${callHref}">${l("Book by phone", "Réserver par téléphone")}</a>
</div>
<section id="menu">
  <h2>${l("The menu", "La carte")}</h2>
  <div class="menu">${menu.map(([title, dishes]) => `<div><h3>${title}</h3><ul>${dishes.map((dish) => `<li>${dish}<i></i></li>`).join("")}</ul></div>`).join("\n    ")}</div>
</section>
<div class="plates">
  ${photo("auberge-main", l("Meat and crisp vegetables on a plate", "Viande et légumes croquants dans une assiette"))}
  ${photo("auberge-vegetables", l("Vegetable dish on a stoneware plate", "Plat végétal dans une assiette en grès"))}
  ${photo("auberge-dessert", l("Dessert with red berries", "Dessert aux fruits rouges"))}
</div>
<section id="house" class="two">
  <div class="stack">
    <h2>${l("In the kitchen and at the table", "En cuisine et en salle")}</h2>
    <div class="grid">${photo("auberge-hands", l("Plates held out in front of a green curtain", "Assiettes présentées devant un rideau vert"))}${photo("auberge-plate", l("A plate brought to the table", "Une assiette servie à table"))}</div>
    <p>${l("Introduce your house in two sentences: who cooks, who welcomes your guests.", "Présentez votre maison en deux phrases&nbsp;: qui cuisine, qui accueille.")}</p>
  </div>
  <div class="stack">
    <h2>${l("Before you come", "Avant de venir")}</h2>
    ${faq([[l("When are you open?", "Quand êtes-vous ouverts&nbsp;?"), when], [l("Where are you?", "Où vous trouver&nbsp;?"), where], [l("What if I have an allergy?", "Et si j’ai une allergie&nbsp;?"), toFill], [l("Can we come as a group?", "Peut-on venir en groupe&nbsp;?"), toFill]])}
  </div>
</section>
<section id="contact" class="two">
  <div class="stack"><h2>${l("Come to the table", "Venir à table")}</h2>${place}</div>
  ${hours}
</section>
${footer(site)}`,
  });
}
