import { describe, expect, it } from "vitest";
import { canManageBilling, hasCancelableSubscription, hasPaidSubscriptionEnded, isGithubShownConnected, showsBillingDetails } from "@/lib/settings/display-state";

const paid = {
  plan: "pro",
  status: "active",
  stripeCustomerId: "cus_test",
  stripeSubscriptionId: "sub_test",
};

describe("hasCancelableSubscription", () => {
  it("shows Cancel Subscription for an active paid plan with a Stripe subscription", () => {
    expect(hasCancelableSubscription(paid)).toBe(true);
    expect(hasCancelableSubscription({ ...paid, plan: "team" })).toBe(true);
    expect(hasCancelableSubscription({ ...paid, status: "past_due" })).toBe(true);
  });

  it("hides it for a Free account, with or without an entitlement row", () => {
    expect(hasCancelableSubscription(null)).toBe(false);
    expect(hasCancelableSubscription(undefined)).toBe(false);
    expect(hasCancelableSubscription({ plan: "free", status: "active" })).toBe(false);
    // A Free account that once paid keeps its Stripe customer id.
    expect(hasCancelableSubscription({ ...paid, plan: "free" })).toBe(false);
  });

  it("hides it for a trial, and for a plan already expired or canceled", () => {
    expect(hasCancelableSubscription({ plan: "trial", status: "active" })).toBe(false);
    expect(hasCancelableSubscription({ ...paid, status: "canceled" })).toBe(false);
    expect(hasCancelableSubscription({ ...paid, status: "expired" })).toBe(false);
  });

  it("hides it without a Stripe customer or subscription", () => {
    expect(hasCancelableSubscription({ ...paid, stripeCustomerId: null })).toBe(false);
    expect(hasCancelableSubscription({ ...paid, stripeSubscriptionId: null })).toBe(false);
  });
});

describe("canManageBilling", () => {
  it("needs a Stripe customer", () => {
    expect(canManageBilling(paid)).toBe(true);
    expect(canManageBilling({ plan: "free" })).toBe(false);
    expect(canManageBilling(null)).toBe(false);
  });

  it("is for an account that has or had a subscription, not for a customer id alone", () => {
    for (const plan of ["free", "trial"]) {
      expect(canManageBilling({ plan, stripeCustomerId: "cus_test" })).toBe(false);
      expect(canManageBilling({ ...paid, plan })).toBe(true);
    }
    expect(canManageBilling({ ...paid, status: "canceled" })).toBe(true);
    expect(canManageBilling({ plan: "pro", stripeCustomerId: "cus_test" })).toBe(true);
  });
});

describe("showsBillingDetails", () => {
  it("is for a plan paid in Stripe, never for a trial or a Free account", () => {
    expect(showsBillingDetails(paid)).toBe(true);
    expect(showsBillingDetails({ ...paid, stripeCustomerId: null })).toBe(false);
    expect(showsBillingDetails({ ...paid, plan: "trial" })).toBe(false);
    expect(showsBillingDetails({ ...paid, plan: "free" })).toBe(false);
    expect(showsBillingDetails(null)).toBe(false);
  });
});

describe("isGithubShownConnected", () => {
  it("says Connected only with a connection and the GitHub App configured", () => {
    const connection = { accessTokenExpiresAt: new Date(Date.now() + 60_000) };
    expect(isGithubShownConnected(connection, true)).toBe(true);
    expect(isGithubShownConnected(connection, false)).toBe(false);
    expect(isGithubShownConnected(undefined, true)).toBe(false);
  });

  it("does not say Connected once the token has expired, or without a date", () => {
    expect(isGithubShownConnected({ accessTokenExpiresAt: new Date(Date.now() - 1) }, true)).toBe(false);
    expect(isGithubShownConnected({ accessTokenExpiresAt: null }, true)).toBe(false);
  });
});

describe("hasPaidSubscriptionEnded", () => {
  it("is true for a Pro or Team plan whose subscription was canceled", () => {
    expect(hasPaidSubscriptionEnded("pro", "canceled")).toBe(true);
    expect(hasPaidSubscriptionEnded("team", "canceled")).toBe(true);
  });

  it("is false for a trial, Free, or a paid plan still active or past due", () => {
    expect(hasPaidSubscriptionEnded("trial", "canceled")).toBe(false);
    expect(hasPaidSubscriptionEnded("free", "canceled")).toBe(false);
    expect(hasPaidSubscriptionEnded("pro", "past_due")).toBe(false);
    expect(hasPaidSubscriptionEnded("pro", "active")).toBe(false);
    expect(hasPaidSubscriptionEnded(null, null)).toBe(false);
  });
});
