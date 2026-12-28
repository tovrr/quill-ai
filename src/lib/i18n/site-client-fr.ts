/**
 * French texts of the two client components of the public pages. They are sent to the browser,
 * so they stay apart from the rest of the site's texts (site-fr.ts).
 */
export const HERO_FR = {
  "Describe a task": "Décrivez une tâche",
  "Build a page": "Créer une page",
  "Write": "Écrire",
  "Analyze": "Analyser",
  "Plan": "Planifier",
  "Accept": "Accepter",
  "Press Tab to accept suggestion, Enter to send. ": "Tab pour accepter la suggestion, Entrée pour envoyer. ",
  "No account needed. Web search needs a free account.": "Sans compte. La recherche web demande un compte gratuit.",
  "Describe your task": "Décrivez votre tâche",
  "Attach a file": "Joindre un fichier",
  "Accept suggestion": "Accepter la suggestion",
  "Run task": "Lancer la tâche",
  "Remove attached file": "Retirer le fichier joint",
  "Starter prompts": "Exemples de demandes",
  "Analyze the attached file: {name}": "Analyse le fichier joint\u00a0: {name}",
  "File is too large for homepage handoff. Open Agent and attach it there.":
    "Ce fichier est trop gros pour la page d’accueil. Ouvrez le chat et joignez-le là-bas.",
  "Could not prepare file handoff. Open Agent and attach it there.":
    "Le fichier n’a pas pu être préparé. Ouvrez le chat et joignez-le là-bas.",

  // Examples typed in the box
  "Build a React landing page with Tailwind and animations...":
    "Crée une page d’accueil React avec Tailwind et des animations…",
  "Write 5 cold email variants for my B2B SaaS targeting CTOs...":
    "Écris 5 versions d’un e-mail de prospection pour mon SaaS B2B, destiné à des directeurs techniques…",
  "Analyze my Q4 sales data and find growth opportunities...":
    "Analyse mes ventes du 4e trimestre et trouve des pistes de croissance…",
  "Create a 30-day social media content calendar for my startup...":
    "Prépare un calendrier de 30 jours pour les réseaux sociaux de ma start-up…",
  "Explain quantum computing in simple terms with examples...":
    "Explique l’informatique quantique simplement, avec des exemples…",

  // Starters
  "Build a landing page for a coffee subscription startup with Tailwind.":
    "Crée une page d’accueil avec Tailwind pour une start-up d’abonnement au café.",
  "Write 3 short cold email variants for a B2B SaaS targeting CTOs.":
    "Écris 3 versions courtes d’un e-mail de prospection pour un SaaS B2B, destiné à des directeurs techniques.",
  "Analyze the pros and cons of moving our app from REST to GraphQL.":
    "Analyse les avantages et les inconvénients de passer notre application de REST à GraphQL.",
  "Plan the first week of a new client project, with one goal for each day.":
    "Planifie la première semaine d’un nouveau projet client, avec un objectif par jour.",
} as const;

export const CHECKOUT_FR = {
  "Start Pro": "Choisir Pro",
  "Pro is not on sale yet.": "Pro n’est pas encore en vente.",
  "Processing...": "Un instant…",
  "Failed to create checkout session": "Le paiement n’a pas pu s’ouvrir. Veuillez réessayer.",
  "You already have a subscription. Manage it from Settings > Plan and usage.":
    "Vous avez déjà un abonnement. Gérez-le dans Réglages → Offre et utilisation.",
} as const;
