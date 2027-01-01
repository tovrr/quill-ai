import type { SiteMessage } from "@/lib/i18n/site";
import type { SitePage } from "@/lib/i18n/site-path";

export interface ChangelogEntry {
  title: SiteMessage;
  text: SiteMessage;
  /** `page` is a page of the site in both languages; `guide` is a guide, in English only. */
  link?: { label: SiteMessage } & ({ page: SitePage } | { guide: string });
  /** Prices and installation stay out of the Android app (see AndroidApp.tsx). */
  websiteOnly?: true;
}

/**
 * What customers can use, newest first, at /changelog. The date is the day it went online.
 * Only add what is already online, in the words of a customer: no security fix, no promise.
 * The owner approves each text before it is published.
 */
export const CHANGELOG: readonly { date: string; entries: readonly ChangelogEntry[] }[] = [
  {
    date: "2027-01-01",
    entries: [
      {
        title: "Put your site online",
        text: "On a computer or a tablet, the “Put online” button of the Canvas guides you: download the file of your page or app, then drop it at Vercel, the company that hosts it under its own terms and prices. Downloaded projects also work better outside Nirlo.",
      },
      {
        title: "Blanks to fill in, not invented facts",
        text: "When your page needs a price, a figure or a customer review you did not give, Nirlo now aims to leave a label to fill in, such as [Price]. AI can still make mistakes: read your page before you publish it.",
      },
      {
        title: "Follow a creation step by step",
        text: "While Nirlo makes a page or an app, the chat shows the current step and the time spent.",
      },
      {
        title: "Report a bug or suggest an idea",
        text: "Once signed in, write to us from the app: a bug, your feedback or a feature you would like. Open “Bug, feedback or idea” in the More menu, or in Settings on a phone.",
      },
    ],
  },
  {
    date: "2026-12-31",
    entries: [
      {
        title: "One card for each creation",
        text: "When you change a page or an app, the chat keeps one card, for the latest version. The older versions still open from the chat, or from a menu in the Canvas.",
      },
      {
        title: "Next.js projects start by themselves, with Pro",
        text: "With Pro or its free trial, the preview of a new Next.js project starts as soon as the project is written. If an error in its code stops the start, Nirlo tries to correct it, twice at most. Each correction counts as one of your messages of the day.",
      },
    ],
  },
  {
    date: "2026-12-30",
    entries: [
      {
        title: "Changes that leave the rest alone",
        text: "Ask for a change to a React app or a Next.js project: in most cases, Nirlo now rewrites only the files that need it, and the others stay as they were.",
      },
      {
        title: "Send an error to Nirlo with one button",
        text: "When your latest creation breaks in the preview, Nirlo shows the error and a “Fix with Nirlo” button. It sends the error in the chat, like any other message.",
      },
      {
        title: "Alerts on your phone or computer",
        text: "Get an alert when a scheduled Autopilot workflow ends, fails or needs you, and, with Pro, when Claude Code waits for your approval. Turn them on in Settings, under General. On iPhone and iPad, first add Nirlo to your Home Screen.",
      },
      {
        title: "Nirlo in its own window",
        text: "Install Nirlo on your phone or your computer from the menu of Chrome or Edge.",
        link: { label: "See how to install it", page: "/download" },
        websiteOnly: true,
      },
      {
        title: "Report an answer",
        text: "A button under each AI answer lets you report it to us, with or without an account.",
      },
    ],
  },
  {
    date: "2026-12-29",
    entries: [
      {
        title: "Edit an Autopilot workflow",
        text: "Change its name, its request, its schedule or its time zone without creating it again.",
      },
      {
        title: "Strict mode for Claude Code",
        text: "Turn on this option of the plugin to refuse the risky commands Nirlo recognises when Nirlo cannot check them, for example during an outage.",
        link: { label: "Read the guide", guide: "connect-claude-code" },
      },
    ],
  },
  {
    date: "2026-12-26",
    entries: [
      {
        title: "Nirlo in French",
        text: "The app and the main pages of the site now exist in French. Choose the language of the app in Settings, under General.",
      },
    ],
  },
  {
    date: "2026-12-25",
    entries: [
      {
        title: "See what Claude Code does",
        text: "Connect Claude Code and see its commands, the names of the files it changes and the web pages it opens, in one log. With Pro, approve the risky commands Nirlo recognises, or stop it before its next action.",
        link: { label: "Read the guide", guide: "connect-claude-code" },
      },
      {
        title: "Ask questions about your files",
        text: "Attach a PDF, an image, a Word or Excel file, or a text file to your message. 3 MB at most per message.",
      },
      {
        title: "Sign in with GitHub",
        text: "You can now sign in with your GitHub account, as well as with Google or your email address.",
      },
    ],
  },
  {
    date: "2026-12-23",
    entries: [
      {
        title: "Your data in your hands",
        text: "In Settings, download your account details and the text of your conversations, or delete your account.",
      },
    ],
  },
  {
    date: "2026-12-22",
    entries: [
      {
        title: "Share a chat",
        text: "Create a link that lets anyone read a chat without an account, and turn it off whenever you want. Images and attached files are not shared.",
      },
    ],
  },
];
