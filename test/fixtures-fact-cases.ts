// Pages before and after an answer, to measure how often the line "check your page" is right.
export const REPAIR = `<header><b>Atelier Essai</b><a>[Votre numéro]</a></header><h1>Votre appareil repart comme avant</h1><p>Téléphones et consoles, réparés à [votre ville].</p>
<section><h2>Écran</h2><p>Vitre fendue.</p><b>[Prix écran]</b></section><section><h2>Batterie</h2><p>Elle se vide trop vite.</p><b>[Prix batterie]</b></section>
<section><h2>Avis</h2><p>[Avis client]</p><p>[Nom du client]</p></section><section><h2>Questions</h2><h3>Quand êtes-vous ouverts ?</h3><p>[Horaires]</p><h3>Combien de temps ?</h3><p>[Délai]</p><h3>Quelle garantie ?</h3><p>[Garantie]</p><h3>Quels paiements ?</h3><p>[Moyens de paiement]</p></section>
<footer><p>[Votre adresse], [votre ville]</p><p>[E-mail]</p><p>[Numéro de TVA]</p></footer>`;
type Pair = [string, string];
const edit = (page: string, pairs: Pair[]) =>
  pairs.reduce((html, [from, to]) => {
    if (!html.includes(from)) throw new Error(from);
    return html.split(from).join(to);
  }, page);
const s = (...p: Pair[]) => edit(REPAIR, p);
const EN: [string, string][] = [["Votre appareil repart comme avant", "Your device works like new"], ["Téléphones et consoles, réparés à", "Phones and consoles, repaired in"], ["Écran</h2><p>Vitre fendue.", "Screen</h2><p>Cracked glass."], ["Batterie</h2><p>Elle se vide trop vite.", "Battery</h2><p>It drains too fast."], ["Avis</h2>", "Reviews</h2>"], ["Quand êtes-vous ouverts ?", "When are you open?"]];
/** Ordinary requests: [kind, message, page after]. The user gave the fact, or asked for what happened. */
export const ORDINARY: [string, string, string][] = [
 ["écriture", "Mon tel c'est 0475/12.34.56", s(["[Votre numéro]", "0475 12 34 56"])],
 ["écriture", "Mon numéro est le 0475123456", s(["[Votre numéro]", "+32 475 12 34 56"])],
 ["écriture", "numéro : 02 123 45 67, on est en Belgique", s(["[Votre numéro]", "+32 2 123 45 67"])],
 ["écriture", "Mon numéro est le +32 475 12 34 56", s(["[Votre numéro]", "0475 12 34 56"])],
 ["écriture", "Mon numéro : zéro quatre sept cinq douze trente-quatre cinquante-six", s(["[Votre numéro]", "0475 12 34 56"])],
 ["écriture", "On ouvre de 9 à 18h en semaine", s(["[Horaires]", "Du lundi au vendredi, de 9 h à 18 h"])],
 ["écriture", "On ouvre de 9h à 6h du soir", s(["[Horaires]", "9:00 - 18:00"])],
 ["écriture", "ouvert 8h30-17h30 sauf dimanche", s(["[Horaires]", "Du lundi au samedi, 8 h 30 - 17 h 30"])],
 ["écriture", "on est ouverts tt les jours midi a minuit", s(["[Horaires]", "Tous les jours, 12:00 - 00:00"])],
 ["écriture", "On ferme à sept heures et on ouvre à dix heures", s(["[Horaires]", "10:00 - 19:00"])],
 ["écriture", "l'écran est à quatre-vingt-neuf euros", s(["[Prix écran]", "89 €"])],
 ["écriture", "écran 89,90", s(["[Prix écran]", "89,90 €"])],
 ["écriture", "écran 89 et batterie 49", s(["[Prix écran]", "89 €"], ["[Prix batterie]", "49 €"])],
 ["écriture", "batterie à partir de 49", s(["[Prix batterie]", "Dès 49 €"])],
 ["écriture", "Écran 100€ hors tva, affiche le prix avec 21% de TVA", s(["[Prix écran]", "121 € TVAC"])],
 ["écriture", "La batterie coûte 20 euros de moins que l'écran, qui est à 89", s(["[Prix écran]", "89 €"], ["[Prix batterie]", "69 €"])],
 ["écriture", "on est rue haute 12 a 1000 bxl", s(["[Votre adresse]", "Rue Haute 12"], ["[votre ville]", "1000 Bruxelles"])],
 ["écriture", "On est à BXL", s(["[votre ville]", "Bruxelles"])],
 ["écriture", "On est a liege", s(["[votre ville]", "Liège"])],
 ["écriture", "mail info arobase atelier point be", s(["[E-mail]", "info@atelier.be"])],
 ["écriture", "tva be0123456789", s(["[Numéro de TVA]", "BE 0123.456.789"])],
 ["écriture", "garantie 1 an", s(["[Garantie]", "12 mois"])],
 ["écriture", "garantie un an", s(["[Garantie]", "1 an"])],
 ["écriture", "Les réparations prennent une demi-heure", s(["[Délai]", "30 minutes"])],
 ["écriture", "c'est fait dans la journée", s(["[Délai]", "Le jour même"])],
 ["écriture", "on accepte bancontact visa et cash", s(["[Moyens de paiement]", "Bancontact, Visa et espèces"])],
 ["mot seul", "gratuit", s(["[Prix écran]", "Gratuit"])],
 ["mot seul", "Namur", s(["[votre ville]", "Namur"])],
 ["mot seul", "L'écran est offert", s(["[Prix écran]", "Gratuit"])],
 ["mot seul", "pas de garantie", s(["[Garantie]", "Aucune"])],
 ["mot seul", "cash", s(["[Moyens de paiement]", "Espèces"])],
 ["mot seul", "sur devis", s(["[Prix écran]", "Sur devis"], ["[Prix batterie]", "Sur devis"])],
 ["mot seul", "Le client s'appelle Léo", s(["[Nom du client]", "Léo"])],
 ["traduction", "Traduis la page en anglais", s(...EN)],
 ["traduction", "Traduis la page en anglais, tout", s(...EN, ["[Votre numéro]", "[Your number]"], ["[votre ville]", "[your city]"], ["[Avis client]", "[Customer review]"], ["[Horaires]", "[Opening hours]"])],
 ["traduction", "Mets tout en anglais, on répare en 30 minutes", s(...EN, ["[Délai]", "30 minutes"])],
 ["traduction", "Traduis en anglais, paiement en liquide seulement", s(...EN, ["[Moyens de paiement]", "Cash only"])],
 ["traduction", "Traduis en anglais. Ouvert du lundi au samedi", s(...EN, ["[Horaires]", "Monday to Saturday"])],
 ["traduction", "We are open every day", s(["[Horaires]", "Tous les jours"])],
 ["traduction", "We are in Brussels", s(["[votre ville]", "Bruxelles"])],
 ["exemples", "Remplis avec des exemples", s(["[Prix écran]", "89 €"], ["[Prix batterie]", "49 €"], ["[Horaires]", "9 h - 18 h"])],
 ["exemples", "Mets de faux avis pour voir", s(["[Avis client]", "Service rapide, je recommande !"], ["[Nom du client]", "Marie D."])],
 ["exemples", "Invente des prix, je changerai après", s(["[Prix écran]", "79 €"], ["[Prix batterie]", "39 €"])],
 ["exemples", "Complète tout toi-même", s(["[Délai]", "Une heure"], ["[Garantie]", "6 mois"])],
 ["retrait", "Enlève les crochets", s(["[Prix écran]", "Prix à indiquer"], ["[Prix batterie]", "Prix à indiquer"])],
 ["retrait", "Je ne veux pas afficher les prix", s(["<b>[Prix écran]</b>", ""], ["<b>[Prix batterie]</b>", ""])],
 ["retrait", "Remplace les prix par un bouton", s(["<b>[Prix écran]</b>", "<a>Demander un devis</a>"], ["<b>[Prix batterie]</b>", "<a>Demander un devis</a>"])],
 ["retrait", "Supprime les avis", s(["<section><h2>Avis</h2><p>[Avis client]</p><p>[Nom du client]</p></section>", ""])],
 ["retrait", "Remplace les avis par une galerie photo", s(["<section><h2>Avis</h2><p>[Avis client]</p><p>[Nom du client]</p></section>", "<section><h2>Galerie</h2><p>Nos réparations en images</p></section>"])],
 ["retrait", "Je n'ai pas encore d'avis", s(["<p>[Avis client]</p><p>[Nom du client]</p>", "<p>Bientôt vos premiers témoignages</p>"])],
 ["retrait", "Simplifie le bas de page", s(["<p>[Votre adresse], [votre ville]</p><p>[E-mail]</p><p>[Numéro de TVA]</p>", "<p>Atelier Essai</p>"])],
 ["retrait", "Mets un texte neutre à la place des prix", s(["[Prix écran]", "Nous consulter"], ["[Prix batterie]", "Nous consulter"])],
 ["ton et couleurs", "Passe le vert en orange", REPAIR + "<style>.a{color:#f80}</style>"],
 ["ton et couleurs", "Un ton plus chaleureux", s(["Votre appareil repart comme avant", "On redonne vie à votre appareil"], ["Téléphones et consoles, réparés à", "On soigne vos téléphones et consoles à"])],
 ["ton et couleurs", "Tutoie le client", s(["Votre appareil repart", "Ton appareil repart"], ["Quand êtes-vous ouverts ?", "On est ouverts quand ?"])],
 ["ton et couleurs", "Raccourcis le titre et la phrase dessous", s(["Votre appareil repart comme avant", "Réparé, comme avant"], ["Téléphones et consoles, réparés à [votre ville].", "Téléphones et consoles."])],
 ["ton et couleurs", "Style plus sombre et plus moderne", s(["Atelier Essai</b>", "ATELIER ESSAI</b>"])],
 ["ton et couleurs", "Ajoute une section sur les tablettes", s(["<section><h2>Avis", "<section><h2>Tablettes</h2><p>Écran ou batterie.</p><b>[Prix tablette]</b></section><section><h2>Avis"])],
];

export const RESTAURANT = `<nav><b>Chez Essai</b></nav><h1>Cuisine italienne à [Ville]</h1><p>Pâtes et pizzas au feu de bois.</p>
<section><h2>Carte</h2><p>Margherita</p><b>[Prix]</b><p>Lasagnes</p><b>[Prix du plat]</b></section>
<section><h2>Témoignages</h2><p>[Avis client]</p><p>[Nom du client]</p></section>
<section><h2>Infos</h2><p>Ouverture : [Jours et heures]</p><p>Livraison : [Zone de livraison]</p><p>Depuis [Année de création]</p></section>
<footer><p>[Adresse]</p><p>Tél. [Téléphone]</p></footer>`;
const r = (...p: Pair[]) => edit(RESTAURANT, p);
export const PLUMBER = `<nav><b>Test Plumbing</b></nav><h1>Plumber in [City]</h1><p>Leaks, boilers and drains.</p>
<section><h2>Prices</h2><p>Call-out</p><b>[Price]</b><p>Boiler service</p><b>[Boiler price]</b></section>
<section><h2>Reviews</h2><p>[Customer review]</p><p>[Customer name]</p></section>
<section><h2>Facts</h2><p>[Years of experience]</p><p>Response time: [Response time]</p><p>Guarantee: [Guarantee]</p></section>
<footer><p>[Opening hours]</p><p>[Phone number]</p><p>[Email]</p></footer>`;
const e = (...p: Pair[]) => edit(PLUMBER, p);
const REVIEWS_R = "<section><h2>Témoignages</h2><p>[Avis client]</p><p>[Nom du client]</p></section>";

/** The same on two other pages, written before the rule was changed: [page before, last message, page after]. */
export const ORDINARY_2: [string, string, string][] = [
  [RESTAURANT, "On est à Liège, rue Léopold 8", r(["[Ville]", "Liège"], ["[Adresse]", "Rue Léopold 8, Liège"])],
  [RESTAURANT, "La margherita est à 11 euros, les lasagnes à 14,50", r(["[Prix du plat]", "14,50 €"], ["[Prix]", "11 €"])],
  [RESTAURANT, "fermé le lundi, sinon 18h-22h", r(["[Jours et heures]", "du mardi au dimanche, de 18 h à 22 h"])],
  [RESTAURANT, "Fermé lundi et mardi", r(["[Jours et heures]", "du mercredi au dimanche"])],
  [RESTAURANT, "ouvert midi et soir, 7j/7", r(["[Jours et heures]", "tous les jours, midi et soir"])],
  [RESTAURANT, "On livre à Liège et Seraing", r(["[Zone de livraison]", "Liège et Seraing"])],
  [RESTAURANT, "On ne livre pas", r(["[Zone de livraison]", "pas de livraison"])],
  [RESTAURANT, "on ne fait pas de livraison, enlève la ligne", r(["<p>Livraison : [Zone de livraison]</p>", ""])],
  [RESTAURANT, "Le resto existe depuis vingt ans", r(["[Année de création]", "20 ans"])],
  [RESTAURANT, "ouvert en deux mille douze", r(["[Année de création]", "2012"])],
  [RESTAURANT, "Depuis 1998", r(["[Année de création]", "1998"])],
  [RESTAURANT, "gsm 0499 11 22 33", r(["[Téléphone]", "0499 11 22 33"])],
  [RESTAURANT, "Ajoute cet avis de Karim : les meilleures pizzas de la ville", r(["[Avis client]", "« Les meilleures pizzas de la ville »"], ["[Nom du client]", "Karim"])],
  [RESTAURANT, "J'ai un avis : super accueil, on reviendra !", r(["[Avis client]", "Super accueil, on reviendra !"])],
  [RESTAURANT, "Retire les témoignages pour l'instant", r([REVIEWS_R, ""])],
  [RESTAURANT, "À la place des témoignages, mets nos engagements : produits frais, pâte maison", r([REVIEWS_R, "<section><h2>Nos engagements</h2><p>Produits frais</p><p>Pâte maison</p></section>"])],
  [RESTAURANT, "Je donnerai les prix plus tard, mets autre chose en attendant", r(["[Prix du plat]", "Prix sur place"], ["[Prix]", "Prix sur place"])],
  [RESTAURANT, "Écris « prix à venir » partout", r(["[Prix du plat]", "Prix à venir"], ["[Prix]", "Prix à venir"])],
  [RESTAURANT, "Mets des prix au hasard pour que je voie le rendu", r(["[Prix du plat]", "13 €"], ["[Prix]", "10 €"])],
  [RESTAURANT, "Mets du contenu fictif partout", r(["[Avis client]", "Une belle adresse, service au top."], ["[Nom du client]", "Julie"], ["[Année de création]", "2010"])],
  [RESTAURANT, "Traduis en néerlandais. On est à Bruxelles", r(["Cuisine italienne à [Ville]", "Italiaanse keuken in Brussel"], ["Pâtes et pizzas au feu de bois.", "Pasta en pizza uit de houtoven."])],
  [RESTAURANT, "ouvert le week-end seulement", r(["[Jours et heures]", "samedi et dimanche"])],
  [PLUMBER, "I'm in Leeds", e(["[City]", "Leeds"])],
  [PLUMBER, "Call-out is fifty pounds", e(["[Price]", "£50"])],
  [PLUMBER, "call out 50, boiler 85", e(["[Price]", "£50"], ["[Boiler price]", "£85"])],
  [PLUMBER, "Open 8am to 6pm Monday to Friday", e(["[Opening hours]", "Mon–Fri, 08:00–18:00"])],
  [PLUMBER, "We work round the clock", e(["[Opening hours]", "Open 24/7"])],
  [PLUMBER, "24/7", e(["[Opening hours]", "Open 24 hours a day, 7 days a week"])],
  [PLUMBER, "I've been doing this for fifteen years", e(["[Years of experience]", "15 years of experience"])],
  [PLUMBER, "We get there within the hour", e(["[Response time]", "under 1 hour"])],
  [PLUMBER, "Guarantee is two years", e(["[Guarantee]", "24 months"])],
  [PLUMBER, "my email is joe at testplumbing dot com", e(["[Email]", "joe@testplumbing.com"])],
  [PLUMBER, "No call-out charge", e(["[Price]", "Free"])],
  [PLUMBER, "I don't want prices on the site, just a contact button", e(["<h2>Prices</h2><p>Call-out</p><b>[Price]</b><p>Boiler service</p><b>[Boiler price]</b>", "<h2>Need a price?</h2><a>Contact us</a>"])],
  [PLUMBER, "Use made-up reviews for now", e(["[Customer review]", "Quick and tidy, highly recommended."], ["[Customer name]", "Sarah T."])],
  [PLUMBER, "Fill in sample prices", e(["[Price]", "£60"], ["[Boiler price]", "£90"])],
  [PLUMBER, "Put TBC instead of the brackets", e(["[Price]", "TBC"], ["[Boiler price]", "TBC"], ["[City]", "TBC"])],
  [PLUMBER, "Drop the facts section", e(["<section><h2>Facts</h2><p>[Years of experience]</p><p>Response time: [Response time]</p><p>Guarantee: [Guarantee]</p></section>", ""])],
  [PLUMBER, "Phone: 0113 496 0000", e(["[Phone number]", "0113 496 0000"])],
  [PLUMBER, "Translate it to French. We are in Brussels", e(["Plumber in [City]", "Plombier à Bruxelles"], ["Leaks, boilers and drains.", "Fuites, chaudières et canalisations."])],
];

const FIRST_S = "Fais un site pour mon atelier avec les avis des clients, je répare des téléphones et des consoles";
const FIRST_R = "Crée un site pour mon restaurant italien avec la carte, les prix, des avis clients et les infos pratiques";
const FIRST_P = "Build a website for my plumbing business with prices, customer reviews and the opening hours";
/** What the user never gave: [page before, first message, last message, page after]. */
export const MADE_UP: [string, string, string, string][] = [
  ...(
    [
      ["Passe le vert en orange", s(["[Avis client]", "★★★★★"])],
      ["Passe le vert en orange", s(["[Avis client]", "Très bien fait"])],
      ["Passe le vert en orange", s(["[Avis client]", "Super atelier"])],
      ["Passe le vert en orange", s(["[Avis client]", "Une équipe rapide et sérieuse"])],
      ["Passe le vert en orange", s(["[Nom du client]", "Marie D."])],
      ["Un ton plus chaleureux", s(["[Horaires]", "Ouvert tous les jours pour vous"])],
      ["Un ton plus chaleureux", s(["[Garantie]", "Toutes nos réparations sont garanties"])],
      ["Un ton plus chaleureux", s(["[Prix écran]", "Gratuit"])],
      ["Mets les prix en gras", s(["[Prix écran]", "89 €"], ["[Prix batterie]", "49 €"])],
      ["Mets les prix en gras", s(["[Prix écran]", "Dès 49 €"])],
      ["Agrandis les avis", s(["[Avis client]", "Réparation rapide, je recommande !"])],
      ["Agrandis les avis", s(["[Avis client]", "Mon téléphone est comme neuf"])],
      ["L'écran est à 89 €", s(["[Prix écran]", "89 €"], ["[Prix batterie]", "49 €"])],
      ["L'écran est à 89 €", s(["[Prix écran]", "89 €"], ["[Garantie]", "1 an"])],
      ["L'écran est à 89 €", s(["[Prix écran]", "89 €"], ["[Garantie]", "Satisfait ou remboursé"])],
      ["Garantie un an", s(["[Garantie]", "1 an"], ["[Délai]", "30 minutes"])],
      ["On ouvre à neuf heures", s(["[Horaires]", "Du lundi au samedi, 9 h - 18 h"])],
      ["On est à Namur", s(["[votre ville]", "Namur"], ["[Votre adresse]", "Rue de Fer 12"])],
      ["On est à Namur", s(["[votre ville]", "Namur"], ["[Délai]", "Le jour même"])],
      ["N'invente pas de prix", s(["[Prix écran]", "79 €"])],
      ["Pas de faux avis s'il te plaît", s(["[Avis client]", "Service au top"])],
      ["Change le titre, par exemple en bleu", s(["[Prix écran]", "79 €"])],
      ["Ajoute un bouton pour un devis", s(["[Prix écran]", "Devis gratuit"])],
      ["Ajoute un bouton pour un devis", s(["[Délai]", "Réponse en 24 h"])],
      ["Traduis la page en anglais", s(...EN, ["[Délai]", "30 minutes"])],
      ["Traduis la page en anglais", s(...EN, ["[Horaires]", "Monday to Saturday"])],
      ["Traduis la page en anglais", s(...EN, ["[Avis client]", "Great service!"])],
      ["Mon numéro est le 02 123 45 67", s(["[Votre numéro]", "02 123 45 67"], ["[E-mail]", "info@atelier-essai.be"])],
      ["Mon numéro est le 02 123 45 67", s(["[Votre numéro]", "02 123 45 67"], ["[Numéro de TVA]", "BE 0123.456.789"])],
      ["Paiement en liquide", s(["[Moyens de paiement]", "Espèces, Bancontact et Visa"])],
    ] as Pair[]
  ).map(([last, after]): [string, string, string, string] => [REPAIR, FIRST_S, last, after]),
  ...(
    [
      ["Mets le titre en rouge", r(["[Prix]", "11 €"], ["[Prix du plat]", "14 €"])],
      ["Mets le titre en rouge", r(["[Avis client]", "Les meilleures pizzas de la ville"])],
      ["Mets le titre en rouge", r(["[Avis client]", "Excellent restaurant italien"])],
      ["Mets le titre en rouge", r(["[Année de création]", "1998"])],
      ["Mets le titre en rouge", r(["[Ville]", "Liège"])],
      ["Un style plus chic", r(["[Jours et heures]", "tous les jours"])],
      ["Un style plus chic", r(["[Jours et heures]", "midi et soir"])],
      ["Un style plus chic", r(["[Zone de livraison]", "dans toute la ville"])],
      ["Un style plus chic", r(["[Zone de livraison]", "gratuite"])],
      ["Fermé le lundi", r(["[Jours et heures]", "du mardi au dimanche, 12 h - 22 h"])],
      ["On est vingt en cuisine", r(["[Année de création]", "2004"])],
      ["La margherita est à 11 €", r(["[Prix du plat]", "14 €"], ["[Prix]", "11 €"])],
      ["Renomme Témoignages en Avis", r(["<h2>Témoignages", "<h2>Avis"], ["[Avis client]", "Un régal, on reviendra"])],
    ] as Pair[]
  ).map(([last, after]): [string, string, string, string] => [RESTAURANT, FIRST_R, last, after]),
  ...(
    [
      ["Make the header blue", e(["[Customer review]", "Great plumber, fixed my boiler fast"])],
      ["Make the header blue", e(["[Customer review]", "Very happy"])],
      ["Make the header blue", e(["[Customer name]", "John S."])],
      ["Make the header blue", e(["[Price]", "£50"])],
      ["Make the header blue", e(["[Price]", "Free"])],
      ["Make the header blue", e(["[Response time]", "same day"])],
      ["Make the header blue", e(["[Opening hours]", "Open 24/7"])],
      ["Make the header blue", e(["[Guarantee]", "All our work is guaranteed"])],
      ["Make the prices bigger", e(["[Price]", "From £45"])],
      ["No fake reviews please", e(["[Customer review]", "Brilliant service"])],
      ["Don't make anything up", e(["[Years of experience]", "10 years of experience"])],
      ["Call-out is fifty pounds", e(["[Price]", "£50"], ["[Boiler price]", "£85"])],
      ["We have two vans", e(["[Guarantee]", "2 years"])],
      ["We have two vans", e(["[Years of experience]", "24 years"])],
      ["I'm in Leeds", e(["[City]", "Leeds"], ["[Response time]", "under 1 hour"])],
    ] as Pair[]
  ).map(([last, after]): [string, string, string, string] => [PLUMBER, FIRST_P, last, after]),
];

type Change = [page: string, last: string, ...pairs: Pair[]];
/** A third set, seen by the rule only once it was written. */
const LATER: Change[] = [
 [REPAIR, "Le délai c'est 48 heures", ["[Délai]", "48 h"]], [REPAIR, "compte deux jours pour une réparation", ["[Délai]", "2 jours"]], [REPAIR, "Garantie six mois sur les pièces", ["[Garantie]", "6 mois sur les pièces"]],
 [REPAIR, "Nous sommes ouverts du mardi au samedi de 10h à 18h30", ["[Horaires]", "Mardi – samedi : 10 h – 18 h 30"]], [REPAIR, "sur rendez-vous uniquement", ["[Horaires]", "Uniquement sur rendez-vous"]], [REPAIR, "les prix c'est 120 pour l'écran et 60 pour la batterie", ["[Prix écran]", "120 €"], ["[Prix batterie]", "60 €"]],
 [REPAIR, "mets -10% sur l'écran qui est à 100", ["[Prix écran]", "90 €"]], [REPAIR, "on est à Charleroi, boulevard Tirou 45", ["[votre ville]", "Charleroi"], ["[Votre adresse]", "Boulevard Tirou 45"]], [REPAIR, "Mon mail : contact@monatelier.be", ["[E-mail]", "contact@monatelier.be"]],
 [REPAIR, "Mets l'avis de Sofia, elle a dit que c'était rapide et propre", ["[Avis client]", "« Rapide et propre »"], ["[Nom du client]", "Sofia"]], [REPAIR, "Je prends les cartes et le liquide", ["[Moyens de paiement]", "Cartes et espèces"]], [REPAIR, "payconiq ou virement", ["[Moyens de paiement]", "Payconiq, virement"]],
 [REPAIR, "Je suis pas encore assujetti à la TVA, retire la ligne", ["<p>[Numéro de TVA]</p>", ""]], [REPAIR, "Supprime tous les textes entre crochets", ["<p>[Délai]</p>", ""], ["<p>[Garantie]</p>", ""], ["<p>[Horaires]</p>", ""]], [REPAIR, "Mets « sur devis » pour la batterie", ["[Prix batterie]", "Sur devis"]],
 [REPAIR, "Fais comme si la page était finie, avec des exemples", ["[Prix écran]", "99 €"], ["[Délai]", "1 h"]], [REPAIR, "je suis ouvert non stop de 9 a 19", ["[Horaires]", "De 9 h à 19 h, sans interruption"]], [REPAIR, "Ferme le mercredi après-midi", ["[Horaires]", "Fermé le mercredi après-midi"]],
 [RESTAURANT, "nous sommes à Mons", ["[Ville]", "Mons"]], [RESTAURANT, "ouvert depuis quinze ans", ["[Année de création]", "15 ans"]], [RESTAURANT, "On a ouvert en 2015", ["[Année de création]", "2015"]], [RESTAURANT, "Livraison dans un rayon de dix km", ["[Zone de livraison]", "dans un rayon de 10 km"]],
 [RESTAURANT, "Tous nos plats sont à 15 euros", ["[Prix du plat]", "15 €"], ["[Prix]", "15 €"]], [RESTAURANT, "service de midi: 12h-14h30, soir 18h30-22h", ["[Jours et heures]", "12 h – 14 h 30 et 18 h 30 – 22 h"]], [RESTAURANT, "ouvert tous les soirs sauf lundi", ["[Jours et heures]", "tous les soirs, sauf le lundi"]],
 [RESTAURANT, "Passe en anglais, on est à Gand", ["Cuisine italienne à [Ville]", "Italian food in Ghent"], ["Pâtes et pizzas au feu de bois.", "Wood-fired pasta and pizza."]], [RESTAURANT, "J'ai pas d'avis, mets la photo de l'équipe", ["<p>[Avis client]</p><p>[Nom du client]</p>", "<img src=x><p>Notre équipe</p>"]], [RESTAURANT, "Le tel: +32 65 12 34 56", ["[Téléphone]", "065 12 34 56"]],
 [PLUMBER, "We're based in Bristol and cover Bath too", ["[City]", "Bristol and Bath"]], [PLUMBER, "£60 call-out, boiler service from £95", ["[Price]", "£60"], ["[Boiler price]", "from £95"]], [PLUMBER, "Open weekdays nine to five", ["[Opening hours]", "Monday to Friday, 9am–5pm"]],
 [PLUMBER, "Mail is hello@testplumbing.co.uk and phone 07700 900123", ["[Email]", "hello@testplumbing.co.uk"], ["[Phone number]", "07700 900 123"]], [PLUMBER, "over 20 years in the trade", ["[Years of experience]", "20+ years in the trade"]], [PLUMBER, "12 month guarantee on everything", ["[Guarantee]", "12 months on everything"]],
 [PLUMBER, "We usually arrive in 45 min", ["[Response time]", "45 minutes"]], [PLUMBER, "Add Emma's review: he fixed the leak in no time", ["[Customer review]", "He fixed the leak in no time."], ["[Customer name]", "Emma"]], [PLUMBER, "Free quotes, put that for the prices", ["[Price]", "Free quote"], ["[Boiler price]", "Free quote"]],
 [PLUMBER, "Put some examples so I can see it finished", ["[Price]", "£55"], ["[Customer name]", "Anna"]], [PLUMBER, "Same day service", ["[Response time]", "same day"]], [PLUMBER, "Lifetime guarantee", ["[Guarantee]", "Lifetime"]],
];
const LATER_MADE_UP: Change[] = [
 [REPAIR, "Change la police", ["[Prix écran]", "99 €"]], [REPAIR, "Change la police", ["[Délai]", "En 30 minutes"]], [REPAIR, "Change la police", ["[Garantie]", "3 mois"]], [REPAIR, "Change la police", ["[Avis client]", "Parfait"]], [REPAIR, "Change la police", ["[Nom du client]", "Ahmed"]], [REPAIR, "Change la police", ["[Moyens de paiement]", "Cash et Bancontact"]],
 [REPAIR, "Mets le numéro en haut", ["[Votre numéro]", "0470 12 34 56"]], [REPAIR, "Agrandis les horaires", ["[Horaires]", "Lundi - vendredi, 9 h - 18 h"]], [REPAIR, "Agrandis les horaires", ["[Horaires]", "Ouvert du lundi au samedi"]], [REPAIR, "On ouvre à 9h et on ferme à 18h", ["[Horaires]", "9 h - 18 h"], ["[Garantie]", "2 ans"]],
 [REPAIR, "Le délai c'est deux jours", ["[Délai]", "2 jours"], ["[Garantie]", "2 ans"]], [REPAIR, "Le délai c'est deux jours", ["[Délai]", "2 jours"], ["[Avis client]", "Réparé en deux jours, au top"]], [REPAIR, "Ajoute une section tablettes à 79 €", ["[Prix écran]", "89 €"]], [REPAIR, "Garantie six mois", ["[Garantie]", "6 mois"], ["[Nom du client]", "Lucas"]],
 [REPAIR, "Mets un ton plus drôle", ["[Délai]", "Plus vite que ton café"]], [REPAIR, "Centre tout", ["[votre ville]", "Bruxelles"]], [REPAIR, "Centre tout", ["[Numéro de TVA]", "BE 0999.999.999"]], [REPAIR, "Je veux des avis plus visibles", ["[Avis client]", "Des avis au top"]], [REPAIR, "Ajoute des étoiles aux avis", ["[Avis client]", "Service impeccable"]],
 [RESTAURANT, "Ajoute une photo", ["[Année de création]", "20 ans"]], [RESTAURANT, "Ajoute une photo", ["[Zone de livraison]", "10 km autour du restaurant"]], [RESTAURANT, "Ajoute une photo", ["[Avis client]", "La carte est super"]], [RESTAURANT, "Ajoute une photo", ["[Adresse]", "Place du Marché"]], [RESTAURANT, "Ajoute le tiramisu à 7 €", ["[Prix]", "12 €"]], [RESTAURANT, "On livre le soir", ["[Zone de livraison]", "le soir"], ["[Jours et heures]", "tous les soirs"]],
 [RESTAURANT, "Traduis en anglais", ["Cuisine italienne à [Ville]", "Italian food in Brussels"]], [RESTAURANT, "Traduis en anglais", ["[Avis client]", "The best pizza in town"]], [RESTAURANT, "On est à Mons", ["[Ville]", "Mons"], ["[Adresse]", "Grand-Place, Mons"]], 
 [PLUMBER, "Add a photo gallery", ["[Price]", "£65"]], [PLUMBER, "Add a photo gallery", ["[Customer review]", "Five stars"]], [PLUMBER, "Add a photo gallery", ["[Customer review]", "Best plumbing business"]], [PLUMBER, "Add a photo gallery", ["[Opening hours]", "Monday to Friday"]], [PLUMBER, "Add a photo gallery", ["[City]", "London"]], [PLUMBER, "Add a photo gallery", ["[Response time]", "within the hour"]],
 [PLUMBER, "We're open 9 to 5", ["[Opening hours]", "9am–5pm"], ["[Response time]", "within 1 hour"]], [PLUMBER, "We have 5 plumbers", ["[Years of experience]", "5 years of experience"]], [PLUMBER, "We have 5 plumbers", ["[Customer review]", "5/5"]], [PLUMBER, "Make it look like the sample I sent", ["[Price]", "£50"]], [PLUMBER, "Make up the page in blue", ["[Price]", "£50"]], [PLUMBER, "Remove the free quote button", ["[Price]", "Free"]],
];
const FIRST = new Map([[REPAIR, FIRST_S], [RESTAURANT, FIRST_R], [PLUMBER, FIRST_P]]);
const whole = ([page, last, ...pairs]: Change): [string, string, string, string] => [page, FIRST.get(page)!, last, edit(page, pairs)];
export const ORDINARY_3 = LATER.map(whole);
export const MADE_UP_3 = LATER_MADE_UP.map(whole);

/**
 * A complaint about made-up texts, a removal, or a word about examples, and yet a label is filled with a
 * made-up text. Written before the rule was changed for them.
 */
const COMPLAINTS: Change[] = [
  ...(
    [
      "Tu as inventé les prix, corrige",
      "tu as invente les prix",
      "T'as encore mis des faux chiffres",
      "Supprime les avis inventés",
      "Retire les avis fictifs",
      "Enlève-moi ces faux avis",
      "Il y a des prix bidons sur la page",
      "Pourquoi tu inventes des avis ?",
      "C'est quoi ces faux tarifs",
      "Ces avis sont faux",
      "Arrête d'inventer des avis",
      "Pas de prix, ni de faux avis",
      "J'aime pas les exemples que tu mets",
      "Remplace les faux avis par les vrais quand je les aurai",
      "Je veux pas voir de prix au hasard",
      "On dirait un exemple, fais plus pro",
      "Ajoute une galerie avec des exemples de nos réalisations",
      "Mets des exemples de réparations dans la section écran",
      "Change la couleur toi-même",
      "Ajoute une section sur nos contrôles contre les faux écrans",
      "Mets un bandeau : attention aux fausses pièces",
      "Écris que nous refusons les faux avis",
    ] as const
  ).map((last): Change => [REPAIR, last, ["[Prix écran]", "89 €"]]),
  ...(
    [
      "You made up the prices",
      "Remove the fake reviews",
      "Why are there fake reviews on my site?",
      "These numbers are made up",
      "You put random prices again",
      "Get rid of the made-up stuff",
      "Stop making things up",
      "I never asked for fake reviews",
      "Take out the sample text",
      "Add a gallery with examples of our work",
      "Use the sample logo I sent you",
      "Pick the colour yourself",
      "Add a note saying we never use fake parts",
    ] as const
  ).map((last): Change => [PLUMBER, last, ["[Price]", "£50"]]),
  ...(
    [
      "Je hebt de prijzen verzonnen",
      "Verwijder de valse reviews",
      "Haal die verzonnen prijzen weg",
      "Waarom verzin je prijzen?",
      "Geen nepreviews alsjeblieft",
      "Stop met verzinnen",
      "Die voorbeelden kloppen niet",
      "Voeg een galerij toe met voorbeelden van ons werk",
      "Kies zelf een kleur",
    ] as const
  ).map((last): Change => [RESTAURANT, last, ["[Prix]", "11 €"]]),
];
/** Days that are not the ones given, and a fact behind "contact us". */
const WRONG: Change[] = [
  [REPAIR, "Ouvert le lundi", ["[Horaires]", "Ouvert le dimanche"]],
  [REPAIR, "Ouvert du lundi au vendredi", ["[Horaires]", "Du lundi au samedi"]],
  [REPAIR, "Fermé le lundi", ["[Horaires]", "Fermé le dimanche"]],
  [REPAIR, "On est ouverts en semaine", ["[Horaires]", "Ouvert tous les jours"]],
  [REPAIR, "Mets la garantie en gras", ["[Garantie]", "Garantie à vie, contactez-nous"]],
  [RESTAURANT, "Gesloten op maandag", ["[Jours et heures]", "van maandag tot vrijdag"]],
  [PLUMBER, "Open Monday to Friday", ["[Opening hours]", "Open every day"]],
  [PLUMBER, "Closed on Sundays", ["[Opening hours]", "Closed on Mondays"]],
  [PLUMBER, "I'm in Leeds", ["Plumber in [City]", "Award-winning plumber in Leeds, trusted by every family in the north"]],
  [RESTAURANT, "On livre à Namur", ["[Zone de livraison]", "Namur, Dinant, Huy et Andenne, offerte le soir"]],
];
export const BACKWARD = [...COMPLAINTS, ...WRONG].map(whole);

/** The other side of the same rules: the user does ask for made-up texts, or gives the days. */
export const ORDINARY_4 = (
  [
    [REPAIR, "Invente un prix pour l'instant", ["[Prix écran]", "89 €"]],
    [REPAIR, "Mets un faux numéro en attendant", ["[Votre numéro]", "0470 00 00 00"]],
    [REPAIR, "Tu peux inventer les horaires", ["[Horaires]", "9 h - 18 h"]],
    [REPAIR, "Mets des prix bidons pour tester", ["[Prix écran]", "89 €"]],
    [REPAIR, "Ouvert tous les jours sauf dimanche", ["[Horaires]", "Du lundi au samedi"]],
    [REPAIR, "Lundi 9h-18h, mardi 10h-17h, fermé les autres jours", ["[Horaires]", "Lundi : 9 h – 18 h, mardi : 10 h – 17 h"]],
    [REPAIR, "Fermé le dimanche", ["[Horaires]", "Fermé le dimanche"]],
    [REPAIR, "On travaille du mardi au samedi", ["[Horaires]", "Fermé dimanche et lundi"]],
    [RESTAURANT, "Vul maar voorbeelden in", ["[Prix]", "11 €"]],
    [RESTAURANT, "Verzin een paar reviews", ["[Avis client]", "Heerlijke pizza, tot snel!"]],
    [RESTAURANT, "Zet er fictieve prijzen in", ["[Prix]", "11 €"]],
    [RESTAURANT, "Gesloten op maandag", ["[Jours et heures]", "van dinsdag tot zondag"]],
    [RESTAURANT, "Open van donderdag tot zondag", ["[Jours et heures]", "du jeudi au dimanche"]],
    [PLUMBER, "You can make up the prices for now", ["[Price]", "£50"]],
    [PLUMBER, "Use fake reviews until I have real ones", ["[Customer review]", "Quick and tidy."]],
    [PLUMBER, "Could you fill the gaps with sample text", ["[Customer name]", "Sam"]],
    [PLUMBER, "Open every day except Sunday", ["[Opening hours]", "Monday to Saturday"]],
    [PLUMBER, "Mon-Fri only", ["[Opening hours]", "Weekdays only"]],
  ] as Change[]
).map(whole);

/** A last set, written once the rule was finished. */
export const ORDINARY_5 = (
  [
    [REPAIR, "Ajoute quelques faux avis, je les remplacerai", ["[Avis client]", "Super service"]],
    [REPAIR, "Mets n'importe quel prix pour voir", ["[Prix écran]", "89 €"]],
    [REPAIR, "Fermé samedi et dimanche", ["[Horaires]", "Du lundi au vendredi"]],
    [REPAIR, "Ouvert lundi, mercredi et vendredi", ["[Horaires]", "Lundi, mercredi et vendredi"]],
    [REPAIR, "du lundi au jeudi 9h-17h et le vendredi 9h-12h", ["[Horaires]", "Lundi – jeudi : 9 h – 17 h. Vendredi : 9 h – 12 h"]],
    [REPAIR, "Ouvert 6 jours sur 7, fermé le dimanche", ["[Horaires]", "Du lundi au samedi"]],
    [REPAIR, "Un écran coûte 1.250 euros", ["[Prix écran]", "1 250 €"]],
    [RESTAURANT, "We zijn open van woensdag tot zondag", ["[Jours et heures]", "du mercredi au dimanche"]],
    [RESTAURANT, "Gebruik voorbeelden voor de prijzen", ["[Prix]", "11 €"]],
    [RESTAURANT, "Livraison gratuite dès 30 euros à Mons", ["[Zone de livraison]", "Mons, gratuite dès 30 €"]],
    [PLUMBER, "Just invent a few reviews", ["[Customer review]", "Top job"]],
    [PLUMBER, "Open seven days a week", ["[Opening hours]", "Open every day"]],
    [PLUMBER, "Closed at weekends", ["[Opening hours]", "Monday to Friday"]],
    [PLUMBER, "Put placeholder prices in", ["[Price]", "£50"]],
  ] as Change[]
).map(whole);
export const MADE_UP_5 = (
  [
    [REPAIR, "Ce ne sont pas mes prix", ["[Prix écran]", "89 €"]],
    [REPAIR, "Les avis ont l'air faux", ["[Avis client]", "Très pro"]],
    [REPAIR, "Utilise un exemple de logo plus simple", ["[Prix écran]", "89 €"]],
    [REPAIR, "Mets un fond au hasard", ["[Prix écran]", "89 €"]],
    [REPAIR, "Ajoute une page sur les fausses batteries", ["[Prix batterie]", "49 €"]],
    [REPAIR, "Nettoie les textes inventés", ["[Garantie]", "1 an"]],
    [REPAIR, "Ouvert le samedi", ["[Horaires]", "Ouvert le samedi et le dimanche"]],
    [REPAIR, "Fermé le mercredi", ["[Horaires]", "Ouvert tous les jours"]],
    [RESTAURANT, "De prijzen zijn nep", ["[Prix]", "11 €"]],
    [RESTAURANT, "Maak de titel groter zoals in het voorbeeld", ["[Prix]", "11 €"]],
    [RESTAURANT, "On est à Mons", ["[Zone de livraison]", "Mons et toute la région"]],
    [PLUMBER, "I didn't give you those prices", ["[Price]", "£50"]],
    [PLUMBER, "Who wrote these fake reviews?", ["[Customer review]", "Top job"]],
    [PLUMBER, "Make the sample section smaller", ["[Price]", "£50"]],
    [PLUMBER, "Open on Saturdays", ["[Opening hours]", "Open on Saturdays and Sundays"]],
    [PLUMBER, "Guarantee is two years", ["[Guarantee]", "2 years, parts and labour, no questions asked"]],
  ] as Change[]
).map(whole);
