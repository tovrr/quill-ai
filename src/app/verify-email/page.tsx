import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/AuthCard";
import { ConfirmEmailForm } from "@/components/auth/ConfirmEmailForm";
import { getTranslator } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslator();
  return { title: `${t("Confirm your email address")} — Nirlo`, robots: { index: false } };
}

export default async function VerifyEmailPage() {
  const { t } = await getTranslator();
  return (
    <AuthCard title={t("Confirm your email address")} back={t("Back to sign in")}>
      <ConfirmEmailForm />
    </AuthCard>
  );
}
