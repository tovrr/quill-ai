"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { CHECKOUT_FR } from "@/lib/i18n/site-client-fr";
import { sitePath } from "@/lib/i18n/site-path";
import { translate, type Locale } from "@/lib/i18n/translate";

/** An error of the server without a French text gives the general message. */
export function checkoutText(locale: Locale, text: string): string {
  if (locale === "en") return text;
  return translate(CHECKOUT_FR, Object.hasOwn(CHECKOUT_FR, text) ? text : "Failed to create checkout session");
}

interface CheckoutButtonProps {
  /** Team is not for sale yet: the checkout route refuses it. */
  plan: "pro";
  locale?: Locale;
  size?: "default" | "sm";
  className?: string;
}

export function CheckoutButton({ plan, locale = "en", size = "sm", className }: CheckoutButtonProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCheckout = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ plan }),
      });

      const payload = (await response.json()) as { error?: string; url?: string };

      if (response.status === 401) {
        window.location.href = `/login?callbackUrl=${encodeURIComponent(sitePath(locale, "/pricing"))}`;
        return;
      }

      if (!response.ok || !payload.url) {
        throw new Error(payload.error ?? "Failed to create checkout session");
      }

      window.location.href = payload.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create checkout session");
      console.error("Checkout error:", err);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className={className}>
      <Button
        type="button"
        size={size}
        className={`w-full ${isLoading ? "opacity-70 cursor-not-allowed" : ""}`}
        disabled={isLoading}
        onClick={handleCheckout}
      >
        {checkoutText(locale, isLoading ? "Processing..." : "Start Pro")}
      </Button>
      {error && <div className="text-red-400 text-sm mt-2">{checkoutText(locale, error)}</div>}
    </div>
  );
}
