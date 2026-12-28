"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { authClient } from "@/lib/auth/client";

/** The trial comes with a new account, so someone already signed in is not offered it. */
export function TrialLink({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    authClient
      .getSession()
      .then((session) => {
        if (!cancelled && session?.data?.user) setSignedIn(true);
      })
      // Without an answer the link stays: most readers of this page have no account.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (signedIn) return null;
  return (
    <Link
      href="/login?tab=signup"
      className="mb-2 flex items-center justify-center h-10 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-medium transition-all"
    >
      {children}
    </Link>
  );
}
