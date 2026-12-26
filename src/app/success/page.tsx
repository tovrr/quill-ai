import type { Metadata } from "next";
import Link from "next/link";
import { CheckIcon, ClockIcon } from "@heroicons/react/24/outline";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { getTranslator } from "@/lib/i18n/server";
import { siteTranslator, type SiteMessage } from "@/lib/i18n/site";
import type { Translate } from "@/lib/i18n/translate";
import { stripeClient } from "@/lib/stripe/client";
import { getPlanFromStripePriceId, PLANS } from "@/lib/stripe/types";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslator();
  // Neutral: the title is the same whether the payment is confirmed or not.
  return { title: t("Payment — Nirlo"), description: t("The status of your Nirlo payment.") };
}

type SearchParams = {
  session_id?: string | string[];
};

type SuccessState = {
  /** Empty when the plan could not be read. */
  planName: string;
  confirmed: boolean;
  message: string;
  /** What the plan includes, as listed on /pricing. Null when the plan could not be read. */
  features: readonly SiteMessage[] | null;
};

async function resolveSuccessState(t: Translate, searchParams?: SearchParams): Promise<SuccessState> {
  const raw = searchParams?.session_id;
  const sessionId = Array.isArray(raw) ? raw[0] : raw;

  if (!sessionId) {
    return {
      planName: "",
      confirmed: false,
      features: null,
      message:
        t("Your payment is being finalized. If this page was opened manually, check Plan and usage in Settings for the latest status."),
    };
  }

  try {
    const checkout = await stripeClient.stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["line_items.data.price"],
    });

    const lineItem = checkout.line_items?.data?.[0];
    const stripePriceId = typeof lineItem?.price === "string" ? lineItem.price : lineItem?.price?.id;
    const plan = getPlanFromStripePriceId(stripePriceId);
    // A price this app does not know opens no plan (see the webhook): announce none.
    if (!plan) throw new Error("Unknown price");
    const { name: planName, features } = plan === "team" ? PLANS.TEAM : PLANS.PRO;

    // A completed page may still wait for its payment.
    const confirmed = checkout.payment_status === "paid" || checkout.payment_status === "no_payment_required";
    return {
      planName,
      confirmed,
      features: confirmed ? features : null,
      message: confirmed
        ? t("Your {plan} subscription is now active.", { plan: planName })
        : t("Your payment is processing. It can take a moment for billing status to refresh."),
    };
  } catch {
    return {
      planName: "",
      confirmed: false,
      features: null,
      message: t("We could not verify this checkout session yet. Visit Settings to confirm subscription status."),
    };
  }
}

export default async function SuccessPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const { locale, t } = await getTranslator();
  const siteText = siteTranslator(locale);
  const state = await resolveSuccessState(t, resolvedSearchParams);

  return (
    <div className="min-h-screen bg-quill-bg text-quill-text flex items-center justify-center">
      <div className="max-w-md mx-auto text-center p-8">
        <QuillLogo size={48} />

        <div className="mt-8">
          <div
            className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${
              state.confirmed ? "bg-[var(--color-quill-green)]/20" : "bg-quill-yellow/20"
            }`}
          >
            {state.confirmed ? (
              <CheckIcon className="h-8 w-8 text-quill-green" aria-hidden="true" />
            ) : (
              <ClockIcon className="h-8 w-8 text-quill-yellow" aria-hidden="true" />
            )}
          </div>

          <h1 className="text-2xl font-bold text-quill-text mb-2">
            {state.confirmed ? t("Welcome to {plan}!", { plan: state.planName }) : t("Checking your payment")}
          </h1>

          <p className="text-quill-muted mb-8">{state.message}</p>

          <div className="space-y-4">
            {state.features && (
              <div className="bg-quill-surface-2 rounded-xl border border-quill-border p-4">
                <h3 className="font-semibold text-quill-text mb-2">{t("Your new features")}</h3>
                <ul className="text-left text-sm text-quill-muted space-y-2">
                  {state.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2">
                      <span className="mt-1.75 h-1.5 w-1.5 shrink-0 rounded-full bg-quill-accent" aria-hidden="true" />
                      {siteText(feature)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3">
              <Link
                href="/agent"
                className="flex-1 flex items-center justify-center h-10 rounded-xl bg-quill-accent hover:bg-quill-accent-2 text-white text-sm font-semibold transition-all"
              >
                {t("Start Building with Nirlo")}
              </Link>

              <Link
                href="/settings"
                className="flex-1 flex items-center justify-center h-10 rounded-xl border border-quill-border text-sm font-medium text-quill-text hover:bg-quill-border transition-all"
              >
                {t("Manage Subscription")}
              </Link>
            </div>
          </div>
        </div>

        {state.confirmed && (
          <p className="text-xs text-quill-muted mt-12">{t("Your billing confirmation has been sent to your email address.")}</p>
        )}
      </div>
    </div>
  );
}
