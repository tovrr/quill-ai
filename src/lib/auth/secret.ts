const BUILD_ONLY_SECRET = "build-time-placeholder-secret-must-be-set-in-env";

type Env = Record<string, string | undefined>;

/**
 * The secret that signs sessions. In production the server does not start without it: the
 * placeholder serves `next build` (which imports the routes but answers no request) and local
 * development only.
 */
export function resolveAuthSecret(env: Env = process.env): string {
  const secret = env.BETTER_AUTH_SECRET;
  // Returned as it is, untrimmed: changing the value would sign everyone out.
  if (secret?.trim()) return secret;

  const isBuild = env.NEXT_PHASE === "phase-production-build";
  if (env.NODE_ENV === "production" && !isBuild) {
    throw new Error("BETTER_AUTH_SECRET is required in production.");
  }
  return BUILD_ONLY_SECRET;
}
