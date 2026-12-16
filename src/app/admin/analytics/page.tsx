"use client";

import { useState } from "react";
import { QuillLogo } from "@/components/ui/QuillLogo";
import type { FunnelReport } from "@/lib/observability/funnel";

// Same storage key as /admin/model-usage: one token for both admin pages.
const STORAGE_KEY = "quill_admin_metrics_token";

function readStoredToken(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

function Card({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-2xl border border-quill-border bg-quill-surface p-4 md:p-5">
      <p className="text-xs font-semibold uppercase tracking-widest text-quill-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-quill-text">{value}</p>
      {hint && <p className="mt-1 text-xs text-quill-muted">{hint}</p>}
    </div>
  );
}

export default function AdminFunnelPage() {
  const [token, setToken] = useState("");
  const [report, setReport] = useState<FunnelReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const nextToken = token.trim() || readStoredToken();
    if (!nextToken) {
      setError("Paste API_METRICS_TOKEN first.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      localStorage.setItem(STORAGE_KEY, nextToken);
    } catch {
      // ignore
    }
    try {
      const res = await fetch("/api/admin/funnel", { headers: { "x-metrics-token": nextToken } });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error ?? `Request failed (${res.status})`);
      setReport(payload as FunnelReport);
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : "Failed to load the funnel");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-quill-bg text-quill-text">
      <nav className="border-b border-quill-border px-4 sm:px-6 h-14 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <QuillLogo size={22} />
          <span className="text-sm font-semibold gradient-text tracking-tight">Quill AI</span>
        </div>
        <a href="/admin" className="text-sm text-quill-muted hover:text-quill-text">
          Back to Admin
        </a>
      </nav>
      <div className="mx-auto max-w-5xl space-y-8 px-4 py-8 md:px-8">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold">Funnel</h1>
          <p className="text-sm text-quill-muted">
            Signups, trials and paying users, counted from the database. Requires API_METRICS_TOKEN.
          </p>
        </div>

        <div className="rounded-2xl border border-quill-border bg-quill-surface p-4 md:p-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            <label className="flex-1 space-y-2">
              <span className="text-sm text-quill-muted">Metrics token</span>
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full rounded-xl border border-quill-border bg-quill-bg px-3 py-2 text-sm outline-none focus:border-quill-border-2"
                placeholder="Paste API_METRICS_TOKEN (empty: use the saved one)"
              />
            </label>
            <button
              onClick={() => void load()}
              disabled={loading}
              className="min-h-11 rounded-xl border border-quill-border px-4 py-2 text-sm text-quill-text hover:border-quill-border-2 disabled:opacity-50"
            >
              {loading ? "Loading..." : "Load funnel"}
            </button>
          </div>
          {error && <p className="mt-3 text-sm text-quill-red">{error}</p>}
        </div>

        {report && (
          <>
            <section className="space-y-3">
              <h2 className="text-lg font-medium">
                Goal: {report.goal.target} paying users by {report.goal.deadline}
              </h2>
              <div className="grid gap-4 sm:grid-cols-3">
                <Card label="Paying now" value={report.goal.paying} hint="Pro or Team, active" />
                <Card label="Still to go" value={report.goal.remaining} />
                <Card label="Pro / Team" value={`${report.totals.paying.pro} / ${report.totals.paying.team}`} />
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-lg font-medium">Recent</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {report.windows.map((window) => (
                  <Card
                    key={window.days}
                    label={`Last ${window.days} days`}
                    value={`${window.signups} signups`}
                    hint={`${window.trialsStarted} trials started`}
                  />
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <h2 className="text-lg font-medium">All time</h2>
              <div className="grid gap-4 sm:grid-cols-3">
                <Card label="Users" value={report.totals.users} />
                <Card label="Trials started" value={report.totals.trialsStarted} />
                <Card label="Trials running" value={report.totals.activeTrials} />
                <Card
                  label="Trial to paid"
                  value={formatRate(report.totals.trialToPaidRate)}
                  hint={`${report.totals.convertedFromTrial} paid, of ${report.totals.trialsDecided} trials ended or paid`}
                />
                <Card label="Past due" value={report.totals.pastDue} />
                <Card label="Canceled" value={report.totals.canceled} />
              </div>
            </section>

            <p className="text-xs text-quill-muted">
              Generated {new Date(report.generatedAt).toLocaleString()}. Check paying users against active subscriptions
              in Stripe.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
