import type { Metadata } from "next";
import { AuthCard } from "@/components/auth/AuthCard";
import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { auth } from "@/lib/auth/server";
import { getTranslator } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getTranslator();
  return { title: `${t("Reset your password")} — Nirlo`, robots: { index: false } };
}

export default async function ForgotPasswordPage() {
  const { t } = await getTranslator();
  return (
    <AuthCard title={t("Reset your password")} back={t("Back to sign in")}>
      {auth.options.emailAndPassword.sendResetPassword ? (
        <ForgotPasswordForm />
      ) : (
        <p className="text-sm text-quill-text">
          {t("Resetting a password by email is not available yet. Write to support@nirlo.app and we will help you.")}
        </p>
      )}
    </AuthCard>
  );
}
