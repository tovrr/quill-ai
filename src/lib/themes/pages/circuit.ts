import { readableOn } from "@/lib/themes/colors";
import { document, faq, footer, nav, photo, type Site } from "@/lib/themes/parts";

export function circuit(site: Site): string {
  const { l, name, city, phone, accent, onAccent, callHref, hours, place, when, where, toFill, priceToFill } = site;
  const tiles = [
    ["circuit-screen", l("A screen being replaced", "Remplacement d’un écran"), l("Screen", "Écran"), l("Cracked glass, damaged picture, touch not working.", "Vitre fendue, image abîmée, tactile en panne.")],
    ["circuit-battery", l("Open phone with its battery", "Téléphone ouvert, batterie visible"), l("Battery", "Batterie"), l("It drains too fast or the device turns off.", "Elle se vide trop vite ou l’appareil s’éteint.")],
    ["circuit-laptop", l("A laptop being repaired", "Réparation d’un ordinateur portable"), l("Computer", "Ordinateur"), l("Keyboard, charging, screen, slowness.", "Clavier, charge, écran, lenteurs.")],
  ];
  const steps = [
    [l("You come by", "Vous passez"), l("Show us the device and tell us what is wrong.", "Montrez-nous l’appareil et dites ce qui ne va pas.")],
    [l("We look", "On regarde"), l("You get a price before any repair.", "Vous recevez un prix avant toute réparation.")],
    [l("You pick it up", "Vous récupérez"), l("We tell you when the device is ready.", "On vous prévient quand l’appareil est prêt.")],
  ];
  return document(site, {
    trade: l(`phone and computer repair in ${city}`, `réparation de téléphones et d’ordinateurs à ${city}`),
    fonts: "family=Red+Hat+Display:wght@400..800",
    css: `
body { --line: #333c3f; --tint: ${readableOn(accent, "#161b1d")}; background: #0c0f10; color: #f2f6f5; font-family: "Red Hat Display", sans-serif; font-size: 17px; }
h1 { max-width: 11ch; font-size: clamp(46px, 8.6vw, 128px); font-weight: 800; line-height: 0.96; letter-spacing: -0.04em; }
h2 { font-size: clamp(30px, 4.4vw, 60px); font-weight: 700; line-height: 1.05; letter-spacing: -0.025em; }
.brand { font-size: 22px; font-weight: 800; }
.button { border-radius: 26px; background: ${accent}; color: ${onAccent}; }
.hero { position: relative; display: flex; flex-direction: column; min-height: clamp(560px, 62vw, 860px); }
.hero > img, .hero > .veil { position: absolute; inset: 0; height: 100%; min-height: 100%; }
.hero > .veil { background: linear-gradient(180deg, rgba(12, 15, 16, 0.66) 0%, rgba(12, 15, 16, 0.18) 34%, #0c0f10 100%); }
.hero > header, .hero > .wrap { position: relative; }
.hero > .wrap { margin-top: auto; padding-block: 40px clamp(36px, 6vw, 84px); }
.pitch { display: flex; flex-wrap: wrap; align-items: center; gap: 20px 40px; margin-top: 28px; font-size: 19px; }
.pitch p { max-width: 36ch; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 16px; margin-top: 32px; }
.tile { overflow: hidden; border-radius: 18px; background: #161b1d; }
.tile img { aspect-ratio: 4 / 3; }
.tile div { padding: 22px 22px 26px; }
.tile h3 { font-size: 24px; }
.tile p { margin-top: 4px; color: #b4bfc1; }
.tile .price { margin-top: 16px; color: var(--tint); }
#steps { background: ${accent}; color: ${onAccent}; }
.steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: 32px; margin-top: 36px; }
.steps > div { padding-top: 16px; border-top: 2px solid; }
.steps h3 { font-size: 25px; }
.steps p { max-width: 32ch; margin-top: 6px; }
#questions img { height: 100%; min-height: 340px; border-radius: 18px; }
#contact { background: #161b1d; }
.phone { color: var(--tint); font-size: 30px; font-weight: 700; }
footer { color: #b4bfc1; }`,
    body: `
<div class="hero">
  ${photo("circuit-hero", l("Gloved hands repairing a phone", "Mains gantées réparant un téléphone"), "", true)}
  <div class="veil"></div>
  <header class="bar"><div class="brand">${name}</div>${nav([["repairs", l("Repairs", "Réparations")], ["steps", l("How it works", "Comment ça marche")], ["questions", "Questions"], ["contact", l("Find us", "Nous trouver")]])}<a class="button" href="${callHref}">${phone}</a></header>
  <div class="wrap">
    <h1>${l("Your device, good as before", "Votre appareil repart comme avant")}</h1>
    <div class="pitch"><a class="button" href="#repairs">${l("See the repairs", "Voir les réparations")}</a><p>${l(`Phones, tablets, computers and consoles, repaired in ${city}.`, `Téléphones, tablettes, ordinateurs et consoles, réparés à ${city}.`)}</p></div>
  </div>
</div>
<section id="repairs">
  <h2>${l("What do we take care of?", "On s’occupe de quoi&nbsp;?")}</h2>
  <div class="grid">
    ${tiles.map(([file, alt, title, text]) => `<article class="tile">${photo(file, alt)}<div><h3>${title}</h3><p>${text}</p><p class="price">${priceToFill}</p></div></article>`).join("\n    ")}
  </div>
</section>
<section id="steps">
  <h2>${l("Three steps, no surprise", "Trois étapes, pas de surprise")}</h2>
  <div class="steps">${steps.map(([title, text]) => `<div><h3>${title}</h3><p>${text}</p></div>`).join("")}</div>
</section>
<section id="questions" class="two">
  ${photo("circuit-microscope", l("A repair under a microscope", "Réparation sous un microscope"))}
  <div class="stack">
    <h2>${l("Your questions", "Vos questions")}</h2>
    ${faq([[l("When are you open?", "Quand êtes-vous ouverts&nbsp;?"), when], [l("Where are you?", "Où vous trouver&nbsp;?"), where], [l("How much does a repair cost?", "Combien coûte une réparation&nbsp;?"), toFill], [l("What happens to my data?", "Que deviennent mes données&nbsp;?"), toFill]])}
  </div>
</section>
<section id="contact" class="two">
  <div class="stack"><h2>${l("Come and see us", "Passez nous voir")}</h2>${place}</div>
  ${hours}
</section>
${footer(site)}`,
  });
}
