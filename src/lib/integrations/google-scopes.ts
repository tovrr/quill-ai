/**
 * What the Workspace page asks Google for.
 *
 * `drive.file` covers only the files Nirlo creates (or that the user opens with it), for both the
 * Drive and the Docs API. Google classes it as non-sensitive. Do not add `drive`, `drive.readonly`
 * or `drive.metadata.readonly`: they are "restricted" and call for a security assessment.
 */
export const GOOGLE_DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export const GOOGLE_WORKSPACE_SCOPES = [
  "openid",
  "email",
  "profile",
  GOOGLE_DRIVE_FILE_SCOPE,
  "https://www.googleapis.com/auth/calendar.readonly",
];

/** Asked for before Drive access was reduced. A connection that holds one is no longer used. */
const RETIRED_SCOPES = new Set([
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/documents.readonly",
]);

/** True for a connection made with the old, wider access: the user has to connect again. */
export function hasRetiredGoogleScopes(scopes: string | null | undefined): boolean {
  // Every connection made since the reduction stores its scopes, so an empty value is an old one.
  if (!scopes) return true;
  return scopes.split(/\s+/).some((scope) => RETIRED_SCOPES.has(scope));
}
