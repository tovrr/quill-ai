/**
 * The fields of an MCP server row that may leave the server. Tokens, the OAuth client secret
 * and the OAuth state stay in the database, even encrypted: the page only needs to know whether
 * a token is set.
 */
const PRIVATE_FIELDS = [
  "authToken",
  "oauthClientSecretEnc",
  "oauthAccessTokenEnc",
  "oauthRefreshTokenEnc",
  "oauthState",
] as const;

type PrivateField = (typeof PRIVATE_FIELDS)[number];

export function toPublicMcpServer<T extends Partial<Record<PrivateField, unknown>>>(
  server: T,
): Omit<T, PrivateField> & { hasAuthToken: boolean; hasOAuthClientSecret: boolean } {
  const copy: Record<string, unknown> = { ...server };
  for (const field of PRIVATE_FIELDS) delete copy[field];
  return {
    ...(copy as Omit<T, PrivateField>),
    hasAuthToken: Boolean(server.authToken),
    hasOAuthClientSecret: Boolean(server.oauthClientSecretEnc),
  };
}
