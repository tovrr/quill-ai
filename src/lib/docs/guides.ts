/** The published guides of /docs. A guide says only what the product does today. */

export interface GuideBlock {
  heading: string;
  /** Paragraphs shown before the steps. */
  text?: string[];
  /** A numbered list, for things done in order. */
  steps?: string[];
  /** A bulleted list. */
  points?: string[];
}

export interface Guide {
  slug: string;
  title: string;
  desc: string;
  category: "Getting Started" | "Control" | "Account & Billing";
  blocks: GuideBlock[];
  link?: { href: string; label: string };
}

export const GUIDES: readonly Guide[] = [
  {
    slug: "what-is-nirlo",
    title: "What is Nirlo?",
    desc: "What Nirlo does today, and what it does not do yet.",
    category: "Getting Started",
    blocks: [
      {
        heading: "In short",
        text: [
          "Nirlo is a hosted workspace where AI agents work for you and you keep control. You ask in plain words, Nirlo picks a model, and you can check what was done.",
        ],
      },
      {
        heading: "What you can do",
        points: [
          "Research the web, with numbered sources you can open.",
          "Write emails, posts and documents.",
          "Build pages, React apps and Next.js projects, with a live preview.",
          "Schedule recurring tasks with Autopilot.",
        ],
      },
      {
        heading: "What you control",
        points: [
          "New Autopilot workflows start as a dry run and wait for your approval.",
          "Tool calls are listed in Agent activity.",
          "Each plan has daily limits and a monthly usage limit.",
        ],
      },
      {
        heading: "Not available yet",
        points: [
          "Connecting your own local model.",
          "Shared workspaces for a team.",
          "Using the tools of a connected MCP server in the chat.",
        ],
      },
    ],
    link: { href: "/docs/first-task", label: "Next: your first task" },
  },
  {
    slug: "first-task",
    title: "Your first task",
    desc: "Send a request, check the answer and ask for changes.",
    category: "Getting Started",
    blocks: [
      {
        heading: "Try it without an account",
        text: [
          "Type a request on the home page and send it. Without an account, your chats are not saved to Nirlo and web search is off.",
        ],
      },
      {
        heading: "Get a good first answer",
        steps: [
          "Say what you want and who it is for. For example: “Write a follow-up email to a client who has not answered our quote.”",
          "Attach a file if the answer depends on it: an image, PDF, text, Markdown, CSV, JSON, Word or Excel file.",
          "Read the answer. For web research, open the numbered sources before you rely on them.",
          "Ask for changes in the same chat. Nirlo keeps the context.",
        ],
      },
      {
        heading: "Build a page",
        text: [
          "Ask for a page or an app, and it opens in Canvas with a live preview and its code. Describe a change to get a new version.",
        ],
      },
      {
        heading: "Check the result",
        text: ["AI can be wrong. Check facts, numbers and code before you use them."],
      },
    ],
    link: { href: "/agent", label: "Open the chat" },
  },
  {
    slug: "autopilot",
    title: "Autopilot: from dry run to approval",
    desc: "Schedule a recurring task, check what it writes, then turn it on.",
    category: "Control",
    blocks: [
      {
        heading: "Create a workflow",
        steps: [
          "Open Agents and create a workflow.",
          "Describe it in one sentence, such as “Every Monday, draft a weekly update for our clients.” Then choose Fill the form: Nirlo fills in the name, the instruction and the schedule.",
          "Check these fields, then save.",
        ],
      },
      {
        heading: "Dry run first",
        text: [
          "A new workflow starts as a dry run. On its schedule, Nirlo writes the result in the run history and saves no chat. A dry run counts toward your usage.",
          "To see a result right away, choose the lightning button (Run workflow now) next to the workflow. It can take up to a minute.",
        ],
      },
      {
        heading: "Approve it",
        steps: [
          "Open Agents and read the past results in Run history. Choose Show all to open a long one. Nirlo keeps the first 2,000 characters of each result.",
          "Open Approvals. Workflows that are still a dry run are listed there.",
          "Choose Turn on when you are happy with it. From the next run, each result is saved as a chat.",
        ],
      },
      {
        heading: "Good to know",
        points: [
          "Nirlo looks for due workflows once a day, around midnight UTC. A workflow set for 9:00 runs at the next check, not at 9:00.",
          "When many workflows are due, some wait for the next daily check.",
          "Run workflow now does not change the schedule. A paused workflow must be resumed first.",
          "Autopilot writes text only. It has no web search and no other tool today.",
          "If the tools Autopilot may use change, active workflows stop until you approve again.",
          "You can pause or delete a workflow at any time.",
        ],
      },
    ],
    link: { href: "/approvals", label: "Open Approvals" },
  },
  {
    slug: "agent-activity",
    title: "Agent activity: what is logged and how to export it",
    desc: "Find what your agents did, and download the log as CSV.",
    category: "Control",
    blocks: [
      {
        heading: "Where to find it",
        text: ["Open Settings, then Agent activity. The most recent actions come first."],
      },
      {
        heading: "What is logged",
        points: [
          "Tool calls in your chats: web search, code runs and knowledge base searches.",
          "Your answers when a tool asks for approval.",
          "Account changes, such as connecting GitHub or adding an MCP server.",
        ],
      },
      {
        heading: "What each line shows",
        text: [
          "The time, where it happened, the action, its status and, on a computer, how long a tool call took. A tool call that did not work is marked Failed.",
        ],
      },
      {
        heading: "Export",
        text: [
          "Choose Download CSV to get up to 1,000 of your latest actions. The file also holds the arguments of each call. Nirlo masks the secrets it recognises, but check the file before you share it.",
        ],
      },
      {
        heading: "Limits",
        points: [
          "Actions are deleted after 90 days.",
          "Chats without an account are not logged.",
          "If the log cannot be written, the tool still runs.",
        ],
      },
    ],
    link: { href: "/settings#agent-activity", label: "Open Agent activity" },
  },
  {
    slug: "plans-and-limits",
    title: "Plans and usage limits",
    desc: "How daily limits, the monthly limit and the trial work.",
    category: "Account & Billing",
    blocks: [
      {
        heading: "Daily limits",
        text: [
          "Each plan has a number of messages and web searches a day. The Pricing page lists them, and Settings shows how many you have used today.",
        ],
      },
      {
        heading: "Monthly limit",
        text: [
          "Each plan also has a fair-use monthly limit. Long answers, advanced models and images use more of it. Settings shows the share you have used.",
          "When the limit is reached, chat, images and Autopilot stop until the 1st of the next month (UTC). A long request can be refused just before.",
        ],
      },
      {
        heading: "Trial",
        text: [
          "Every new account gets 7 days of Pro, without a card. After that, the account moves to the Free plan unless you subscribe.",
        ],
      },
      {
        heading: "Cancel",
        text: [
          "Cancel from Settings at any time. Your plan stays active until the end of the period you paid for.",
        ],
      },
    ],
    link: { href: "/pricing", label: "See the plans" },
  },
];

export function findGuide(slug: string): Guide | undefined {
  return GUIDES.find((guide) => guide.slug === slug);
}
