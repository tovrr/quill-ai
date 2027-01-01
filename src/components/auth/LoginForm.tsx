"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { QuillLogo } from "@/components/ui/QuillLogo";
import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { useSystemText, useT } from "@/components/LocaleProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/client";
import { sanitizeReturnPath } from "@/lib/mobile-auth";
import { SocialSignInButton } from "@/components/auth/SocialSignInButton";
import { readLoginFields } from "@/lib/auth/login-fields";
import { loginErrorText, signInFailedText } from "@/lib/auth/social-sign-in";
import Link from "next/link";

type Tab = "signin" | "signup";

const neverChanges = () => () => {};

export function LoginForm({ githubEnabled }: { githubEnabled: boolean }) {
  const t = useT();
  const systemText = useSystemText();
  const router = useRouter();
  const searchParams = useSearchParams();
  // Only same-origin paths (no protocol-relative, external, control-character or /login URLs).
  const callbackUrl = sanitizeReturnPath(searchParams.get("callbackUrl") ?? "/agent");

  const [tab, setTab] = useState<Tab>(searchParams.get("tab") === "signup" ? "signup" : "signin");
  const [passwordShown, setPasswordShown] = useState(false);
  // False in the HTML of the server.
  const ready = useSyncExternalStore(neverChanges, () => true, () => false);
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
    setPasswordShown(false);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // Read from the fields, not from a state: a password manager can fill them without an event.
    const fields = readLoginFields(new FormData(e.currentTarget));
    if (!fields) return;
    const { email, password, name } = fields;
    // A browser offers to save a password only from a password field.
    setPasswordShown(false);
    setLoading(true);
    setError("");
    setSuccess("");

    try {
      if (tab === "signup") {
        const { error: signUpError } = await authClient.signUp.email({
          email,
          name,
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
        email,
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

  const passwordId = tab === "signup" ? "new-password" : "current-password";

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
                aria-pressed={tab === name}
                onClick={() => handleTabChange(name)}
                className={`h-auto flex-1 py-1.5 rounded-lg text-sm font-medium ${
                  tab === name ? "bg-quill-border text-quill-text shadow-sm" : "text-quill-muted hover:text-quill-text"
                }`}
              >
                {name === "signin" ? t("Sign in") : t("Sign up")}
              </Button>
            ))}
          </div>

          <form method="post" onSubmit={handleSubmit} className="flex flex-col gap-4">
            {tab === "signup" && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="name" className="text-xs font-medium text-quill-muted">
                  {t("Name")} <span className="text-quill-muted">{t("(optional)")}</span>
                </label>
                <Input id="name" name="name" type="text" autoComplete="name" placeholder={t("Your name")} className="h-11 px-4" />
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label htmlFor="email" className="text-xs font-medium text-quill-muted">{t("Email address")}</label>
              <Input
                id="email"
                name="email"
                type="email"
                // "username", not "email": the address is what a password manager pairs with the password.
                autoComplete="username"
                placeholder="you@example.com"
                required
                autoFocus
                className="h-11 px-4"
              />
            </div>

            {/* One field per tab, so that the browser fills a saved password in one and suggests a new one in the other. */}
            <div key={tab} className="relative flex flex-col gap-1.5">
              <label htmlFor={passwordId} className="text-xs font-medium text-quill-muted">{t("Password")}</label>
              <div className="relative">
                <Input
                  id={passwordId}
                  name="password"
                  type={passwordShown ? "text" : "password"}
                  autoComplete={passwordId}
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  minLength={8}
                  // Not only spaces. The browser shows the title when it refuses.
                  pattern=".*\S.*"
                  title={t("At least 8 characters.")}
                  aria-describedby={tab === "signup" ? "password-hint" : undefined}
                  className="h-11 pl-4 pr-12"
                />
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setPasswordShown((shown) => !shown)}
                  aria-label={passwordShown ? t("Hide password") : t("Show password")}
                  className="absolute inset-y-0 right-0 h-11 w-11 rounded-xl p-0 text-quill-muted hover:text-quill-text"
                >
                  {passwordShown ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                </Button>
              </div>
              {tab === "signup" && (
                <p id="password-hint" className="text-xs text-quill-muted">{t("At least 8 characters.")}</p>
              )}
              {/* After the field, so that Tab goes from the email address to the password. */}
              {tab === "signin" && (
                <Link href="/forgot-password" className="absolute -top-3 right-0 py-3 text-xs text-quill-muted transition-colors hover:text-quill-text">
                  {t("Forgot your password?")}
                </Link>
              )}
            </div>

            {error && (
              <p role="alert" className="text-xs text-quill-red bg-[var(--color-quill-red)]/10 border border-[var(--color-quill-red)]/20 rounded-lg px-3 py-2">
                {systemText(error)}
              </p>
            )}
            {success && (
              <p role="status" className="text-xs text-quill-green bg-[var(--color-quill-green)]/10 border border-[var(--color-quill-green)]/20 rounded-lg px-3 py-2">
                {success}
              </p>
            )}

            <Button
              type="submit"
              disabled={!ready || loading}
              className="h-11 w-full rounded-xl bg-quill-accent text-sm font-semibold text-white shadow-lg shadow-[var(--color-quill-glow-22)] hover:bg-quill-accent-2 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading
                ? tab === "signup" ? t("Creating account…") : t("Signing in…")
                : tab === "signup" ? t("Create account") : t("Sign in")}
            </Button>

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
              <div className="mt-4 flex flex-col gap-3">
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
