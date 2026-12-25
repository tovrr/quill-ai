"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";
import { sanitizeReturnPath } from "@/lib/mobile-auth";
import { SocialSignInButton } from "@/components/auth/SocialSignInButton";
import { loginErrorText, signInFailedText } from "@/lib/auth/social-sign-in";
import Link from "next/link";

type Tab = "signin" | "signup";

export function LoginForm({ githubEnabled }: { githubEnabled: boolean }) {
  const t = useT();
  const systemText = useSystemText();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Only same-origin paths (no protocol-relative, external, control-character or /login URLs).
  const callbackUrl = sanitizeReturnPath(searchParams.get("callbackUrl") ?? "/agent");

  const [tab, setTab] = useState<Tab>(searchParams.get("tab") === "signup" ? "signup" : "signin");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(() => loginErrorText(searchParams));
  const [success, setSuccess] = useState("");

  useEffect(() => {
    let cancelled = false;

    authClient.getSession().then((session) => {
      if (cancelled) return;
      if (session?.data?.user) {
        router.replace(callbackUrl);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [callbackUrl, router]);

  const handleTabChange = (next: Tab) => {
    setTab(next);
    setError("");
    setSuccess("");
    setEmail("");
    setName("");
    setPassword("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;
    setLoading(true);
    setError("");
    setSuccess("");

    try {
      if (tab === "signup") {
        const { error: signUpError } = await authClient.signUp.email({
          email: email.trim(),
          name: name.trim() || email.split("@")[0],
          password,
        });

        if (signUpError) {
          setError(signUpError.message ?? "Registration failed. Please try again.");
          setLoading(false);
          return;
        }
        setSuccess(t("Account created! Signing you in…"));
      }

      const { error: signInError } = await authClient.signIn.email({
        email: email.trim(),
        password,
      });

      if (signInError) {
        setError(signInError.message ?? "Sign in failed. Please check your credentials and try again.");
        setLoading(false);
      } else {
        router.push(callbackUrl);
      }
    } catch (err) {
      console.error("Auth error:", err);
      setError(err instanceof Error ? err.message : "Something went wrong. Check your connection and try again.");
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-quill-bg flex items-center justify-center px-4">
      {/* Background glow */}
      <div
        className="fixed top-0 left-1/2 -translate-x-1/2 w-150 h-100 rounded-full opacity-15 pointer-events-none"
        style={{ background: "radial-gradient(ellipse at center, rgba(239,68,68,0.8) 0%, transparent 70%)", filter: "blur(60px)" }}
      />

      <div className="relative w-full max-w-sm">
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-quill-surface border border-quill-border flex items-center justify-center mb-4">
            <QuillLogo size={28} />
          </div>
          <h1 className="font-[family-name:var(--font-sora)] text-2xl font-semibold tracking-[-0.025em]">{t("Welcome to Nirlo")}</h1>
          <p className="text-sm text-quill-muted mt-1 text-center">{t("Secure control center for AI agents")}</p>
        </div>

        {/* Card */}
        <div className="bg-quill-surface-2 border border-quill-border rounded-2xl p-6">
          {/* Tab switcher */}
          <div className="flex rounded-xl bg-quill-surface p-1 mb-5">
            {(["signin", "signup"] as Tab[]).map((name) => (
              <Button
                key={name}
                type="button"
                variant="ghost"
                onClick={() => handleTabChange(name)}
                className={`h-auto flex-1 py-1.5 rounded-lg text-sm font-medium ${
                  tab === name ? "bg-quill-border text-quill-text shadow-sm" : "text-quill-muted hover:text-quill-text"
                }`}
              >
                {name === "signin" ? t("Sign in") : t("Sign up")}
              </Button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {tab === "signup" && (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-quill-muted">
                  {t("Name")} <span className="text-quill-muted">{t("(optional)")}</span>
                </label>
                <Input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("Your name")}
                  className="w-full rounded-xl border-quill-border bg-quill-surface px-4 py-2.5 text-sm text-quill-text placeholder-quill-muted"
                />
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-quill-muted">{t("Email address")}</label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                autoFocus
                className="w-full rounded-xl border-quill-border bg-quill-surface px-4 py-2.5 text-sm text-quill-text placeholder-quill-muted"
              />
            </div>

            <div className="relative flex flex-col gap-1.5">
              <label className="text-xs font-medium text-quill-muted">{t("Password")}</label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                minLength={8}
                className="w-full rounded-xl border-quill-border bg-quill-surface px-4 py-2.5 text-sm text-quill-text placeholder-quill-muted"
              />
              {/* After the field, so that Tab goes from the email address to the password. */}
              {tab === "signin" && (
                <Link href="/forgot-password" className="absolute -top-3 right-0 py-3 text-xs text-quill-muted transition-colors hover:text-quill-text">
                  {t("Forgot your password?")}
                </Link>
              )}
            </div>

            {/* Google and GitHub */}
            <div className="mt-4">
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-quill-border" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-quill-bg px-2 text-quill-muted">{t("Or continue with")}</span>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-3">
                {(githubEnabled ? (["google", "github"] as const) : (["google"] as const)).map((provider) => (
                  <SocialSignInButton
                    key={provider}
                    provider={provider}
                    redirectPath={callbackUrl}
                    onFailedChange={(failed) => setError(failed ? signInFailedText(provider) : "")}
                  />
                ))}
              </div>
            </div>

            {error && (
              <p className="text-xs text-quill-red bg-[var(--color-quill-red)]/10 border border-[var(--color-quill-red)]/20 rounded-lg px-3 py-2">
                {systemText(error)}
              </p>
            )}
            {success && (
              <p className="text-xs text-quill-green bg-[var(--color-quill-green)]/10 border border-[var(--color-quill-green)]/20 rounded-lg px-3 py-2">
                {success}
              </p>
            )}

            <Button
              type="submit"
              disabled={loading || !email.trim() || !password.trim()}
              className="h-auto w-full rounded-xl bg-quill-accent py-2.5 text-sm font-semibold text-white shadow-lg shadow-[var(--color-quill-glow-22)] hover:bg-quill-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading
                ? tab === "signup" ? t("Creating account…") : t("Signing in…")
                : tab === "signup" ? t("Create account") : t("Continue with email")}
            </Button>
          </form>

          <p className="text-xs text-quill-muted text-center mt-4">
            {tab === "signin"
              ? t("Enter your email and password to sign in.")
              : t("Free to use. No credit card required.")}
          </p>
        </div>

        {/* Guest */}
        <div className="flex items-center justify-center mt-4">
          <Link href="/agent" className="text-xs text-quill-muted hover:text-quill-text transition-colors">
            {t("Continue without signing in →")}
          </Link>
        </div>
      </div>
    </div>
  );
}
