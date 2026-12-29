"use client";

import { useEffect, useRef, useState } from "react";
import { takeLinkToken } from "@/lib/auth/password-forms";

/** The token of the page's link: null until the browser has read it, "" when there is none. */
export function useLinkToken(): string | null {
  const [token, setToken] = useState<string | null>(null);
  const kept = useRef("");

  useEffect(() => {
    const read = () => {
      kept.current = takeLinkToken(window) || kept.current;
      setToken(kept.current);
    };
    read();
    // A second link opened in the same tab changes only the fragment.
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  return token;
}
