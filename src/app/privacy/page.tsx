import { LegalLayout } from "@/components/legal/LegalLayout";
import { englishMetadata } from "@/lib/seo/site";

export const metadata = englishMetadata({
  path: "/privacy",
  title: "Privacy Policy — Nirlo",
  description: "How Nirlo collects, uses, and protects your personal data.",
});

export default function PrivacyPage() {
  return (
    <LegalLayout
      title="Privacy Policy"
      subtitle="How we collect, use, and protect your data."
      lastUpdated="January 2, 2027"
      sections={[
        {
          title: "Information We Collect",
          content: [
            "Account information: email address and display name provided at registration.",
            "If you sign in with GitHub, Nirlo reads your GitHub name, profile picture and email addresses. It keeps the name, the picture and one address, and no access to your GitHub account.",
            "Conversation data: messages, prompts, and AI responses within your sessions.",
            "Files you attach to a saved conversation are stored with it and are deleted when you delete that conversation.",
            "Usage data: the models you use, token counts, estimated cost, the actions your agents take, and error logs. We use it to apply plan limits, control costs and fix problems.",
            "Sign-in and technical data: the IP address and browser of each session, and the IP address in our technical logs. We use them to protect accounts and to fix problems.",
            "Payment information: handled entirely by Stripe. We never store card numbers or payment credentials on our servers.",
          ],
        },
        {
          title: "How We Use Your Information",
          content: [
            "To provide and improve the Nirlo service.",
            "To process your requests and generate AI responses.",
            "To manage your account and subscription plan.",
            "We do not send marketing emails without your explicit consent. Stripe may email you receipts for your payments.",
            "To detect and prevent abuse, fraud, and misuse of the platform.",
            "To understand overall usage and costs. We do not use your conversations to train AI models.",
          ],
        },
        {
          title: "Data Storage and Retention",
          content: [
            "Conversation history is stored in our Neon PostgreSQL database and linked to your account.",
            "Signed-in users can manage and delete conversation history directly in the app.",
            "Images you generate are stored with the conversation they belong to and are deleted when you delete that conversation.",
            "When you report an AI answer, we keep that answer, your choice and, if you are signed in, your account ID, so that we can review it. Reports are deleted with your account, and after 90 days at most.",
            "When you send us a bug, feedback or an idea from the app, we receive it by email, with your email address, your account ID, the page you were on and your browser version. We keep that email only as long as we need it to handle your message. To have it deleted sooner, write to support@nirlo.app.",
            "If you ask to be told when Pro goes on sale, we keep that request with your account until the email is sent, you change your mind or you delete your account.",
            "Your conversations are private unless you create a share link. Anyone with that link can read the messages sent up to the moment you created or updated it, without an account. You can turn the link off at any time, and deleting the conversation also turns it off.",
            "You may delete your account at any time from Settings → Account.",
            "When you delete your account, your profile, chats, files, images, knowledge base, workflows, connections, agent keys and the activity of your agents are deleted from our database. Usage statistics, such as the model, tokens and cost, are kept without a link to you. If the account had the free Pro trial, we keep a coded fingerprint of its email address for 12 months, only to give the trial once per address. The address cannot be read from it. Backups and technical logs expire on their own schedule. Stripe keeps payment records as the law requires.",
            "If your subscription still renews, you need to cancel it before you can delete your account.",
          ],
        },
        {
          title: "Third-Party Services",
          content: [
            "AI model providers: your prompts are sent to the provider that serves the model chosen for your message. This is Google (Gemini API), or OpenRouter or the Vercel AI Gateway, which pass the request to the model's own vendor. Each provider's data processing terms apply.",
            "Nirlo does not train AI models on your conversations. Your messages are sent to the AI providers listed on this page, and their own terms apply.",
            "OpenAI: if you use the knowledge base, your documents and search queries are sent to OpenAI to create embeddings.",
            "Tavily: when web search is on, your search queries are sent to Tavily to fetch results.",
            "Tavily may use search queries to improve its service, so avoid putting personal information in a web search.",
            "E2B: when Nirlo runs code for you, the code and the files it needs are sent to an E2B cloud sandbox.",
            "unpkg, esm.sh and Google Fonts: when you preview a generated page, your browser can load code or fonts from them. They then receive your IP address, as any website does.",
            "Google: if you connect it, Nirlo reads your calendar events and only the Drive files and documents it created. GitHub: if you connect it, Nirlo reads the repositories needed for your requests. You can also remove Nirlo’s access from your Google or GitHub account settings.",
            "When you choose to publish to GitHub, Nirlo creates a branch and a pull request in your repository.",
            "MCP servers: Nirlo does not use them yet. If you saved one before, we keep its address and its access until you remove it or delete your account.",
            "Claude Code: if you connect it, the Nirlo plugin on your computer sends us the name of each tool it uses, whether it worked, how long it took, an identifier of the session, the first line of each command, the path of each changed file and the address of each web page. Before a command that sends code, deletes files or data, or puts something online, it also sends us the lines that do it and the folder it runs in, so that you can approve them. It does not send your files or your conversation, but the first line of a command can contain part of them. We delete these actions after 90 days.",
            "Alerts: if you turn them on, the service of your browser (Google, Apple, Mozilla or Microsoft) delivers them to your device. Nirlo encrypts their text, so this service cannot read it. They stop when you turn them off or sign out.",
            "Neon (PostgreSQL): hosts our database. Data is encrypted at rest and in transit.",
            "Stripe: processes all payments. We share only what Stripe requires (email, subscription tier).",
            "Resend: sends the emails about your account, such as the link to choose a new password. It receives your email address and the content of that email. It also carries the messages you send us from the app form.",
            "Cloudflare and Google (Gmail): Cloudflare receives the emails you send to our nirlo.app addresses and forwards them to our mailbox at Google (Gmail).",
            "Vercel: hosts the application. Standard infrastructure logging applies.",
          ],
        },
        {
          title: "Cookies and Tracking",
          content: [
            "We use a session cookie set by Better Auth to keep you signed in, a cookie to recognize a browser where you have already signed in or chosen a new password, which protects your account, and a cookie to remember the language of the app. No advertising cookies.",
            "We use Vercel Web Analytics and Vercel Speed Insights to count page views and measure page performance. They do not use cookies. You can turn both off for the browser you are using in Settings → Privacy. We do not use advertising trackers (Google Analytics, Meta Pixel, etc.).",
            "We collect minimal server-side logs for security and error monitoring.",
          ],
        },
        {
          title: "Your Rights",
          content: [
            "Access: request a copy of all data we hold about you.",
            "Correction: write to support@nirlo.app to correct your account information.",
            "Deletion: permanently delete your account, as described in Data Storage and Retention.",
            "Portability: download your conversations in JSON format (Settings → Privacy → Download your data).",
            "If you are located in the EU/EEA, you have additional rights under GDPR including the right to lodge a complaint with your local data protection authority.",
          ],
        },
        {
          title: "Security",
          content: "We use encryption in transit (TLS) and at rest, session cookies, and access controls to protect your data. No system is 100% secure — if you discover a vulnerability, please report it to security@nirlo.app.",
        },
        {
          title: "Changes to This Policy",
          content: "We may update this policy from time to time. We will notify you by email or via an in-app banner at least 14 days before significant changes take effect. Your continued use of Nirlo after that date constitutes acceptance.",
        },
      ]}
    />
  );
}
