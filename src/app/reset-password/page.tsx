import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/AuthCard";
import { ResetPasswordForm } from "@/components/auth/ResetPasswordForm";
import { getTranslator } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslator();
  return { title: `${t("Choose a new password")} — Nirlo`, robots: { index: false } };
}

export default async function ResetPasswordPage() {
  const { t } = await getTranslator();
  return (
    <AuthCard title={t("Choose a new password")} back={t("Back to sign in")}>
      <ResetPasswordForm />
    </AuthCard>
  );
}
