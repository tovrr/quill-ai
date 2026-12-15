import type { Metadata } from "next";

// The page is a client component (it holds the token), so its title lives here.
export const metadata: Metadata = {
  title: "Funnel — Quill AI",
  robots: { index: false, follow: false },
};

export default function AdminAnalyticsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
