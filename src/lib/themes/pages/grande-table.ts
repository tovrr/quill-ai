import { readableOn } from "@/lib/themes/colors";
import { document, faq, footer, nav, photo, type Site } from "@/lib/themes/parts";

export function grandeTable(site: Site): string {
  const { l, name, city, accent, onAccent, callHref, hours, place, when, where, toFill, priceToFill } = site;
  const menu: [string, string[]][] = [
    [l("To start", "Pour commencer"), [l("Your starter of the moment", "Votre entrée du moment"), l("Your soup", "Votre soupe"), l("Your cold starter", "Votre entrée froide")]],
    [l("To follow", "Pour suivre"), [l("Your dish of the day", "Votre plat du jour"), l("Your vegetarian dish", "Votre plat végétarien"), l("Your homemade dessert", "Votre dessert maison")]],
  ];
  return document(site, {
    trade: l(`seasonal cooking in ${city}`, `cuisine de saison à ${city}`),
    fonts: "family=Figtree:wght@400;600&amp;family=Gloock",
    css: `
body { --line: #b9bfab; background: #f3f4ec; color: #1d2419; font-family: Figtree, sans-serif; font-size: 18px; }
h1, h2, .phone, .menu li { font-family: Gloock, serif; font-weight: 400; }
h1 { font-size: clamp(56px, 12.4vw, 180px); line-height: 0.95; }
h2 { font-size: clamp(34px, 5vw, 68px); line-height: 1.04; }
.button { border-radius: 4px; background: ${accent}; color: ${onAccent}; }
.hero { position: relative; display: flex; flex-direction: column; min-height: clamp(600px, 66vw, 900px); color: #fff; }
.hero > img, .hero > .veil { position: absolute; inset: 0; height: 100%; min-height: 100%; }
.hero > .veil { background: linear-gradient(180deg, rgba(20, 16, 10, 0.74), rgba(20, 16, 10, 0.5) 45%, rgba(20, 16, 10, 0.62)); }
.hero > header, .hero > .wrap { position: relative; }
.hero > .wrap { display: flex; flex-direction: column; align-items: center; gap: 22px; margin-block: auto; padding-block: 40px; text-align: center; font-size: 21px; }
.hero .button { margin-left: auto; }
#house { align-items: center; }
#house p { max-width: 42ch; font-size: 20px; }
#house img { aspect-ratio: 5 / 6; max-height: 760px; }
#menu { background: #e4e8d8; }
#menu h2 { text-align: center; }
.menu { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 40px clamp(32px, 6vw, 90px); margin-top: 40px; }
.menu h3 { margin-bottom: 6px; color: ${readableOn(accent, "#e4e8d8")}; font-size: 18px; font-weight: 600; }
.menu li { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 14px 0; border-bottom: 1px solid #c3c9b4; list-style: none; font-size: 22px; }
.menu span { color: #59604d; font: 16px Figtree, sans-serif; white-space: nowrap; }
.rooms { display: grid; grid-template-columns: 3fr 2fr; }
.rooms img { --h: clamp(260px, 44vw, 600px); height: var(--h); min-height: var(--h); max-height: var(--h); }
#contact { --line: currentColor; background: ${accent}; color: ${onAccent}; }
.phone { font-size: 36px; }
footer { background: #1d2419; color: #cfd3c4; }`,
    body: `
<div class="hero">
  ${photo("grande-table-hero", l("Round table covered with dressed plates", "Table ronde couverte d’assiettes dressées"), "", true)}
  <div class="veil"></div>
  <header class="bar">${nav([["menu", l("The menu", "La carte")], ["house", l("The house", "La maison")], ["contact", l("Find us", "Nous trouver")]])}<a class="button" href="${callHref}">${l("Book", "Réserver")}</a></header>
  <div class="wrap"><h1>${name}</h1><p>${l(`Seasonal cooking in ${city}`, `Cuisine de saison à ${city}`)}</p></div>
</div>
<section id="house" class="two">
  <div class="stack">
    <h2>${l("We cook what the market gives us", "On cuisine ce que le marché nous donne")}</h2>
    <p>${l("Your story in a few sentences: where you come from, what you love to serve, who is in the kitchen.", "Votre histoire en quelques phrases&nbsp;: d’où vous venez, ce que vous aimez servir, qui est en cuisine.")}</p>
    <a class="button" href="${callHref}">${l("Book by phone", "Réserver par téléphone")}</a>
  </div>
  ${photo("grande-table-plate", l("Plate with flowers on a white tablecloth", "Assiette fleurie sur une nappe blanche"))}
</section>
<section id="menu">
  <h2>${l("The menu", "La carte")}</h2>
  <div class="menu">${menu.map(([title, dishes]) => `<div><h3>${title}</h3><ul>${dishes.map((dish) => `<li>${dish}<span>${priceToFill}</span></li>`).join("")}</ul></div>`).join("\n    ")}</div>
</section>
<div class="rooms">
  ${photo("grande-table-room", l("Stone room in the sunlight", "Salle en pierre baignée de soleil"))}
  ${photo("grande-table-glasses", l("Wooden table with two plates and glasses", "Table en bois avec deux assiettes et des verres"))}
</div>
<section class="two">
  <h2>${l("Before you come", "Avant de venir")}</h2>
  ${faq([[l("When are you open?", "Quand êtes-vous ouverts&nbsp;?"), when], [l("Where are you?", "Où vous trouver&nbsp;?"), where], [l("What if I have an allergy?", "Et si j’ai une allergie&nbsp;?"), toFill], [l("Can we come as a group?", "Peut-on venir en groupe&nbsp;?"), toFill]])}
</section>
<section id="contact" class="two">
  <div class="stack"><h2>${l("Shall we keep a table for you?", "On vous garde une table&nbsp;?")}</h2>${place}</div>
  ${hours}
</section>
${footer(site)}`,
  });
}
