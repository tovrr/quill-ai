/** The published guides of /docs. A guide says only what the product does today. */

export interface GuideBlock {
  heading: string;
  /** Not shown in the Android app, which has no purchase to manage. */
  websiteOnly?: true;
  /** Paragraphs shown before the steps. */
  text?: string[];
  /** A numbered list, for things done in order. */
  steps?: string[];
  /** Lines to copy, shown after the text and before the steps. */
  code?: string;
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
          "Nirlo shows you what Claude Code does on your computer. With Pro, you can approve the risky commands Nirlo recognises, or stop the agent before its next action. Nirlo also has its own chat and scheduled tasks.",
        ],
      },
      {
        heading: "What you can do",
        points: [
          "Connect Claude Code and see its actions in one log.",
          "Research the web, with numbered sources you can open.",
          "Write emails, posts and documents.",
          "Build pages, React apps and Next.js projects, with a live preview.",
          "Schedule recurring tasks with Autopilot.",
        ],
      },
      {
        heading: "What you control",
        points: [
          "With Pro, the risky commands Nirlo recognises in Claude Code wait for your answer, and you can stop the agent.",
          "New Autopilot workflows start as a dry run and wait for your approval.",
          "The actions of Claude Code and the tools used in your chats are listed in Agent activity.",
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
          "Open Agents and read the past results in Run history. Choose Show all to open a long one. Nirlo keeps the first 20,000 characters of each result.",
          "Open Approvals. Workflows that are still a dry run are listed there.",
          "Choose Turn on when you are happy with it. From the next run, each result is saved as a chat.",
        ],
      },
      {
        heading: "Good to know",
        points: [
          "Nirlo looks for due workflows every hour, on the hour (UTC). A workflow starts at the first check after its time, so it can start up to an hour late.",
          "When many workflows are due, each account gets one turn before any account gets a second. The others wait for the next hourly check.",
          "You can have up to 3 active workflows on Free and 10 on Pro. Dry runs count too.",
          "If you move from Pro to Free, or when your trial ends, your active workflows keep running, within the usage limits of Free. To start another one, you must have fewer than 3 active.",
          "Run workflow now does not change the schedule. A paused workflow must be resumed first.",
          "To be told on your phone when a scheduled run ends, open Nirlo there, then Settings, General, and turn on Alerts on this device.",
          "Autopilot writes text only. It has no web search and no other tool today.",
          "If the tools Autopilot may use change, active workflows stop until you approve again.",
          "You can edit, pause or delete a workflow at any time.",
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
          "Your answers when a tool or Claude Code asks for approval, and the actions Nirlo refused.",
          "Account changes, such as connecting GitHub or removing an MCP server.",
          "Actions of Claude Code on your computer, if you connect it.",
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
    slug: "connect-claude-code",
    title: "Connect Claude Code to Nirlo",
    desc: "See what Claude Code does on your computer. With Pro, approve the risky commands Nirlo recognises, or stop it before its next action.",
    category: "Control",
    blocks: [
      {
        heading: "Before you start",
        points: [
          "You need a Nirlo account, and Claude Code on your computer.",
          "You also need Node.js 18 or later. Run node --version in a terminal to check.",
          "Seeing the actions of Claude Code is free. Approving them and stopping the agent are part of Pro, and of the 7-day trial.",
        ],
      },
      {
        heading: "1. Create a key",
        text: [
          "In Nirlo, open Settings, then Connections. Under Agent keys, name your key, choose Create a key and copy it. It is shown only once.",
        ],
      },
      {
        heading: "2. Install the Nirlo plugin",
        text: ["Paste this sentence in Claude Code:"],
        code: "Read https://nirlo.app/docs/connect-claude-code and install the Nirlo plugin for me.",
      },
      {
        heading: "Or run the two commands yourself",
        text: ["In a terminal:"],
        code: "claude plugin marketplace add https://nirlo.app/claude-code/marketplace.json\nclaude plugin install nirlo@nirlo",
      },
      {
        heading: "3. Enter your key",
        text: ["Never paste the key in a conversation. Enter it yourself, in the plugin's settings:"],
        steps: [
          "In a terminal, start Claude Code and type /plugin.",
          "Open the Installed tab and choose nirlo, then Configure options.",
          "Paste your key and save. Then start a new Claude Code session.",
        ],
      },
      {
        heading: "4. Check that it works",
        text: [
          "Ask Claude Code to run a command, such as git status. In Nirlo, open Settings, then Agent activity: the command is there, marked Claude Code.",
        ],
      },
      {
        heading: "5. Approve or deny an action",
        text: [
          "Before it sends code (git push), deletes files or data, or puts something online, Claude Code waits for you. Open Approvals in Nirlo, on your computer or your phone, then choose Approve or Deny.",
          "Without an answer within 5 minutes, the action is denied. To be told on your phone, open Nirlo there, then Settings, General, and turn on Alerts on this device.",
          "When Nirlo cannot show you the whole command, Claude Code can still ask you on your computer after you approve.",
        ],
      },
      {
        heading: "6. Change the rules or stop the agent",
        points: [
          "In Approvals, under Your agents, open Rules. For each kind of action, choose Ask me, Never allow or Do not ask in Nirlo.",
          "Choose Stop to refuse the next action of the agent and end its turn. Choose Resume to let it work again.",
          "When Pro or the trial ends, the rules no longer apply: Claude Code follows its own permissions. An agent you stopped stays stopped until you choose Resume.",
        ],
      },
      {
        heading: "7. Strict mode (optional)",
        text: [
          "Strict mode is off by default. When Nirlo does not answer, Claude Code then goes on with its own permissions.",
          "With strict mode on, the risky commands Nirlo recognises are refused when Nirlo cannot check them: during an outage, without internet, or when the key is missing or revoked.",
        ],
        steps: [
          "In Claude Code, type /plugin, open the Installed tab and choose nirlo, then Configure options.",
          "Turn on Strict mode and save. Then start a new Claude Code session.",
        ],
        points: [
          "Other actions still go on when Nirlo does not answer, even if you stopped the agent.",
          "During an outage, your rules cannot be read: a risky command is refused even if you chose Do not ask in Nirlo.",
          "Strict mode needs version 1.3.0 of the plugin or later.",
        ],
      },
      {
        heading: "What is sent to Nirlo",
        points: [
          "The name of the tool, whether it worked, how long it took and an identifier of the session.",
          "Before each action, the name of the tool and an identifier of the session, to check that the agent is not stopped.",
          "When a command sends code, deletes files or data, or puts something online: the lines that do it, up to 10, and the folder it runs in, with ~ for your home folder.",
          "For a command: its first line, up to 500 characters. Nirlo keeps 200 of them and masks the secrets it recognises, not all of them.",
          "For a changed file: its path in the project. For a web page: its address, without what follows the question mark.",
        ],
      },
      {
        heading: "What stays on your computer",
        points: [
          "Your files and the output of commands, except what appears in the first line of a command.",
          "Your conversation with Claude Code.",
          "The files Claude Code only reads, the words it searches for and the data it gives to MCP tools.",
        ],
      },
      {
        heading: "Limits",
        points: [
          "Nirlo recognises the usual commands, such as git push, rm or vercel. It does not recognise all of them, and a script can hide one.",
          "MCP tools and the files Claude Code changes itself are logged but do not wait for you. Stop applies to them too.",
          "Stop does not cut a command that already runs, or a file Claude Code only reads.",
          "Up to 1,000 actions a day are logged.",
          "You can approve up to 200 actions a day. After that, the actions that need your approval are refused until the next day.",
          "If Nirlo does not answer, Claude Code goes on with its own permissions, and the action is not logged. With strict mode on, the risky commands Nirlo recognises are refused instead.",
        ],
      },
      {
        heading: "Update the plugin",
        text: ["To get the latest version, run these two lines in a terminal, then restart Claude Code:"],
        code: "claude plugin marketplace update nirlo\nclaude plugin update nirlo@nirlo",
      },
      {
        heading: "Disconnect",
        text: [
          "Revoke the key in Nirlo: it stops working right away. Claude Code then goes on with its own permissions, even if you stopped it in Nirlo. With strict mode on, risky commands are refused until you turn it off or remove the plugin. To remove the plugin, run this in a terminal:",
        ],
        code: "claude plugin uninstall nirlo@nirlo",
      },
    ],
    link: { href: "/settings#connections", label: "Create a key" },
  },
  {
    slug: "plans-and-limits",
    title: "Plans and usage limits",
    desc: "How daily limits, the monthly limit and the trial work.",
    category: "Account & Billing",
    blocks: [
      {
        heading: "What each plan controls",
        points: [
          "Free: see the actions of Claude Code in your activity log, and keep up to 3 active Autopilot workflows.",
          "Pro and the trial: also approve or deny the risky commands Nirlo recognises, stop the agent, and keep up to 10 active workflows.",
        ],
      },
      {
        heading: "Daily limits",
        text: [
          "Each plan has a number of messages and web searches a day. Settings shows how many you have used today.",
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
          "Every new account gets 7 days of Pro once its email address is confirmed, without a card. After that, the account moves to the Free plan. The monthly usage limit is lower during the trial than on Pro.",
        ],
      },
      {
        heading: "Cancel",
        websiteOnly: true,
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
