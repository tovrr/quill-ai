import { document, faq, footer, nav, photo, type Site } from "@/lib/themes/parts";

export function atelier(site: Site): string {
  const { l, name, city, phone, accent, onAccent, callHref, hours, place, when, where, toFill, priceToFill } = site;
  const devices: [string, string, string[]][] = [
    ["phone", l("Phone", "Téléphone"), [l("Screen", "Écran"), l("Battery", "Batterie"), l("Charging port", "Connecteur de charge"), l("Camera", "Appareil photo")]],
    ["tablet", l("Tablet", "Tablette"), [l("Screen", "Écran"), l("Battery", "Batterie"), l("Charging port", "Connecteur de charge"), l("Buttons", "Boutons")]],
    ["computer", l("Computer", "Ordinateur"), [l("Screen", "Écran"), l("Keyboard", "Clavier"), l("Battery", "Batterie"), l("Disk and memory", "Disque et mémoire")]],
    ["console", "Console", [l("Disc drive", "Lecteur de disque"), l("HDMI port", "Prise HDMI"), l("Fan", "Ventilateur"), l("Controller", "Manette")]],
  ];
  return document(site, {
    trade: l(`repair workshop in ${city}`, `atelier de réparation à ${city}`),
    fonts: "family=Archivo:wdth,wght@100..125,400..800",
    css: `
body { --line: #cdd3db; background: #fff; color: #10151c; font-family: Archivo, sans-serif; font-size: 17px; }
h1, h2 { font-weight: 800; font-stretch: 112%; letter-spacing: -0.02em; }
h1 { font-size: clamp(38px, 6.2vw, 84px); line-height: 1.02; }
h2 { font-size: clamp(28px, 3.6vw, 46px); line-height: 1.1; }
.brand { font-size: 22px; font-weight: 800; font-stretch: 118%; }
.button { border-radius: 10px; background: ${accent}; color: ${onAccent}; }
.bar .button { background: #10151c; color: #fff; }
.hero { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 350px), 1fr)); }
.hero .wrap { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 24px; padding-block: clamp(36px, 7vw, 96px); }
.hero p { max-width: 34ch; color: #414b59; font-size: 19px; }
.hero img { height: 100%; min-height: clamp(340px, 52vw, 660px); max-height: 760px; }
.devices { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; width: 100%; }
.devices label { display: flex; align-items: center; min-height: 64px; padding: 0 16px; border: 1px solid #10151c; border-radius: 10px; font-weight: 700; cursor: pointer; }
.devices input { position: absolute; opacity: 0; }
.devices label:has(:checked) { background: #10151c; color: #fff; }
.repairs { display: none; list-style: none; border-top: 2px solid #10151c; }
.repairs li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 16px 0; border-bottom: 1px solid var(--line); font-weight: 600; }
.repairs li span { color: #5a6472; font-size: 15px; font-weight: 400; }
${devices.map(([id]) => `#repairs:has(#${id}:checked) .for-${id}`).join(", ")} { display: block; }
#workshop { background: ${accent}; color: ${onAccent}; }
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: clamp(6px, 1vw, 12px); margin-top: 24px; }
.grid img { aspect-ratio: 4 / 5; border-radius: 10px; }
.team img { aspect-ratio: 3 / 2; border-radius: 10px; }
#contact, footer { --line: #3a424e; background: #10151c; color: #fff; }
.phone { font-size: 28px; font-weight: 700; }
footer { color: #c3cad4; }`,
    body: `
<header class="bar"><div class="brand">${name}</div>${nav([["repairs", l("Repairs", "Réparations")], ["workshop", l("The workshop", "L’atelier")], ["contact", l("Find us", "Nous trouver")]])}<a class="button" href="${callHref}">${phone}</a></header>
<div class="hero">
  <div class="wrap">
    <h1>${l("Cracked screen, tired battery? We fix it.", "Écran cassé, batterie fatiguée&nbsp;? On répare.")}</h1>
    <p>${l(`Your repair workshop in ${city}. Bring your device, we look at it together.`, `Votre atelier de réparation à ${city}. Passez avec votre appareil, on regarde ensemble.`)}</p>
    <a class="button" href="#repairs">${l("See the repairs", "Voir les réparations")}</a>
  </div>
  ${photo("atelier-hero", l("Phone with a cracked screen on an orange background", "Téléphone à l’écran fissuré sur fond orange"), "", true)}
</div>
<section id="repairs" class="two">
  <div class="stack">
    <h2>${l("Which device?", "Quel appareil&nbsp;?")}</h2>
    <div class="devices">${devices.map(([id, label], at) => `<label><input type="radio" name="device" id="${id}"${at === 0 ? " checked" : ""}>${label}</label>`).join("")}</div>
  </div>
  <div>
    ${devices.map(([id, , repairs]) => `<ul class="repairs for-${id}">${repairs.map((repair) => `<li>${repair}<span>${priceToFill}</span></li>`).join("")}</ul>`).join("\n    ")}
  </div>
</section>
<section id="workshop">
  <h2>${l("In the workshop", "Dans l’atelier")}</h2>
  <div class="grid">
    ${photo("atelier-parts", l("Parts of a phone laid out on a workbench", "Pièces d’un téléphone rangées sur un établi"))}
    ${photo("atelier-board", l("A circuit board repaired with tweezers", "Réparation d’une carte électronique à la pince"))}
    ${photo("atelier-screwdriver", l("Screwdriver on an open phone", "Tournevis sur un téléphone ouvert"))}
  </div>
</section>
<section class="two">
  <div class="stack team">
    <h2>${l("Who does the repairs?", "Qui répare&nbsp;?")}</h2>
    ${photo("atelier-hands", l("Hands at work on an open phone", "Mains au travail sur un téléphone ouvert"))}
    <p>${l("Introduce yourself in two sentences: your first name, your experience.", "Présentez-vous en deux phrases&nbsp;: votre prénom, votre expérience.")}</p>
  </div>
  <div class="stack">
    <h2>${l("Your questions", "Vos questions")}</h2>
    ${faq([[l("When are you open?", "Quand êtes-vous ouverts&nbsp;?"), when], [l("Where are you?", "Où vous trouver&nbsp;?"), where], [l("How much does a repair cost?", "Combien coûte une réparation&nbsp;?"), toFill], [l("What happens to my data?", "Que deviennent mes données&nbsp;?"), toFill]])}
  </div>
</section>
<section id="contact" class="two">
  <div class="stack"><h2>${l("Come to the workshop", "Passez à l’atelier")}</h2>${place}</div>
  ${hours}
</section>
${footer(site)}`,
  });
}
