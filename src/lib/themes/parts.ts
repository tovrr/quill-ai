import type { Locale } from "@/lib/i18n/translate";
import { DAY_NAMES, type ThemeValues } from "@/lib/themes/catalog";
import { textOn } from "@/lib/themes/colors";

/** What every theme page is made of. All the texts given by the customer are escaped here, once. */
export type Site = {
  locale: Locale;
  /** The English or the French text. */
  l: (en: string, fr: string) => string;
  name: string;
  city: string;
  phone: string;
  /** Where a "call us" button leads. */
  callHref: string;
  accent: string;
  onAccent: string;
  hours: string;
  /** Address, phone number and, when there is an address, the way there. */
  place: string;
  /** "Tuesday to Saturday, 10:00 to 18:30." */
  when: string;
  where: string;
  toFill: string;
  priceToFill: string;
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
}

export function siteOf(values: ThemeValues, locale: Locale): Site {
  const l = (en: string, fr: string) => (locale === "fr" ? fr : en);
  const city = escapeHtml(values.city) || l("[your town]", "[votre ville]");
  const address = escapeHtml(values.address) || l("[Your address]", "[Votre adresse]");
  const phone = escapeHtml(values.phone) || l("[Your number]", "[Votre numéro]");
  const callHref = /\d/.test(values.phone) ? `tel:${values.phone.replace(/[^\d+]/g, "")}` : "#contact";
  const days = DAY_NAMES[locale];
  const [first, last] = values.days.split("-").map(Number);
  const time = `${values.opens} ${l("to", "à")} ${values.closes}`;
  const hours = days
    .map((day, at) => `<li><span>${day}</span><span>${at >= first && at <= last ? time : l("Closed", "Fermé")}</span></li>`)
    .join("");
  const everyDay = last - first === 6;
  const when = locale === "fr"
    ? `${everyDay ? "Tous les jours" : `Du ${days[first].toLowerCase()} au ${days[last].toLowerCase()}`}, de ${time}.`
    : `${everyDay ? "Every day" : `${days[first]} to ${days[last]}`}, ${time}.`;
  const map = `https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(`${values.address}, ${values.city}`).replace(/'/g, "%27")}`;
  const route = values.address
    ? `<a class="route" href="${map}" target="_blank" rel="noopener">${l("Get directions", "Voir l’itinéraire")}</a>`
    : "";
  return {
    locale,
    l,
    name: escapeHtml(values.name),
    city,
    phone,
    callHref,
    accent: values.color,
    onAccent: textOn(values.color),
    hours: `<ul class="hours">${hours}</ul>`,
    place: `<p>${address}, ${city}</p><a class="phone" href="${callHref}">${phone}</a>${route}`,
    when,
    where: `${address}, ${city}.`,
    toFill: l("Your answer goes here.", "Votre réponse à indiquer."),
    priceToFill: l("Price to add", "Prix à indiquer"),
  };
}

export function photo(name: string, alt: string, className = "", first = false): string {
  return `<img${className && ` class="${className}"`} src="/theme-photos/${name}.jpg" alt="${escapeHtml(alt)}"${first ? "" : ' loading="lazy"'}>`;
}

export function nav(links: [string, string][]): string {
  return `<nav>${links.map(([id, text]) => `<a href="#${id}">${text}</a>`).join("")}</nav>`;
}

export function faq(questions: [string, string][]): string {
  return `<div class="faq">${questions.map(([question, answer]) => `<details><summary>${question}</summary><p>${answer}</p></details>`).join("\n")}</div>`;
}

export function footer({ name, city, l }: Site): string {
  return `<footer><span>${name}, ${city}</span><span>${l("Legal notice to add", "Mentions légales à compléter")}</span></footer>`;
}

// The Canvas preview forces "height: auto" on the images of a narrow page: a photo with a set height also needs a min-height.
const BASE_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html { scroll-behavior: smooth; -webkit-text-size-adjust: 100%; }
body { margin: 0; line-height: 1.5; overflow-wrap: break-word; }
h1, h2, h3, p, ul { margin: 0; padding: 0; }
h1, h2 { text-wrap: balance; }
img { display: block; width: 100%; object-fit: cover; }
a { color: inherit; }
a:focus-visible, summary:focus-visible, label:focus-within { outline: 3px solid currentColor; outline-offset: 3px; }
section, header.bar, footer, .wrap { padding-inline: clamp(20px, 5vw, 72px); }
section { padding-block: clamp(48px, 7.4vw, 104px); }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 44px clamp(32px, 5vw, 72px); }
.stack { display: flex; flex-direction: column; align-items: flex-start; gap: 20px; }
.stack > .faq, .stack > .grid { width: 100%; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding-block: 18px; }
nav { display: flex; justify-content: center; gap: clamp(18px, 2.6vw, 36px); }
nav a { display: inline-flex; align-items: center; min-height: 44px; text-decoration: none; white-space: nowrap; }
nav a:hover { text-decoration: underline; text-underline-offset: 5px; }
.button { display: inline-flex; align-items: center; justify-content: center; min-height: 52px; padding: 8px 28px; text-decoration: none; font-weight: 600; transition: filter 0.15s; }
.button:hover { filter: brightness(1.1); }
.bar .button { min-height: 44px; padding-inline: 20px; }
.hours { list-style: none; }
.hours li { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
.faq { border-top: 1px solid var(--line); }
.faq details { border-bottom: 1px solid var(--line); }
.faq summary { display: flex; align-items: center; justify-content: space-between; gap: 20px; min-height: 44px; padding: 18px 0; cursor: pointer; font-weight: 600; list-style: none; }
.faq summary::-webkit-details-marker { display: none; }
.faq summary::after { content: ""; flex: none; width: 9px; height: 9px; margin: -4px 4px 0 0; border: solid; border-width: 0 2px 2px 0; transform: rotate(45deg); }
.faq details[open] summary::after { transform: rotate(225deg); margin-top: 4px; }
.faq p { max-width: 52ch; padding-bottom: 18px; }
.phone { display: inline-flex; align-items: center; min-height: 44px; text-decoration: none; line-height: 1.2; }
.route { display: inline-flex; align-items: center; min-height: 44px; text-underline-offset: 5px; }
footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 28px; padding-block: 22px; font-size: 15px; }
@media (max-width: 820px) { nav { display: none; } }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } .button { transition: none; } }`;

export function document(site: Site, page: { trade: string; fonts: string; css: string; body: string }): string {
  return `<!DOCTYPE html>
<html lang="${site.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${site.name}, ${page.trade}</title>
<meta name="description" content="${site.name}, ${page.trade}. ${site.when}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${page.fonts}&amp;display=swap">
<style>${BASE_CSS}
${page.css.trim()}
</style>
</head>
<body>
${page.body.trim()}
</body>
</html>`;
}
