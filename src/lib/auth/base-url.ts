import { isEmailConfigured } from "@/lib/email/send";

export function normalizeOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;

  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

/** The address of the site, from the settings of the server. */
export function authBaseUrl(): string | undefined {
  const explicit = normalizeOrigin(process.env.BETTER_AUTH_URL);
  if (explicit) return explicit;

  const publicUrl = normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (publicUrl) return publicUrl;

  const vercel = process.env.VERCEL_URL?.trim();
  if (vercel) {
    const withProtocol = vercel.startsWith("http") ? vercel : `https://${vercel}`;
    return normalizeOrigin(withProtocol);
  }

  return undefined;
}

/** Whether an email with a link to the site can be sent: the email service is set, and the address of the site known. */
export function canSendAccountLinks(): boolean {
  return isEmailConfigured() && authBaseUrl() !== undefined;
}
