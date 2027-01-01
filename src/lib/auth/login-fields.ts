/**
 * The values of the sign-in and sign-up form, or null when the address or the password is missing.
 * Without a name, a new account takes the start of its address.
 */
export function readLoginFields(data: FormData): { email: string; password: string; name: string } | null {
  const value = (field: string) => String(data.get(field) ?? "");
  const email = value("email").trim();
  // Sent as typed: a space can be part of a password.
  const password = value("password");
  if (!email || !password.trim()) return null;
  return { email, password, name: value("name").trim() || email.split("@")[0] };
}
