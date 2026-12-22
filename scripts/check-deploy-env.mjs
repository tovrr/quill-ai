// Runs before `next build` on Vercel only (`buildCommand` in vercel.json): a deployment without one
// of these variables would go online broken, so it stops here and the current version stays up.
// Prints variable names, never values.
import { pathToFileURL } from "node:url";

const ALWAYS = ["DATABASE_URL", "BETTER_AUTH_SECRET"];
const PRODUCTION = [...ALWAYS, "BETTER_AUTH_URL", "GOOGLE_GENERATIVE_AI_API_KEY"];

/** Names of the variables that are missing or blank. Anything but a preview is held to the production list. */
export function missingDeployEnv(env) {
  const required = env.VERCEL_ENV === "preview" ? ALWAYS : PRODUCTION;
  return required.filter((name) => !env[name]?.trim());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.env.VERCEL_ENV ?? "unknown";
  const missing = missingDeployEnv(process.env);
  if (missing.length > 0) {
    console.error(`Deployment stopped (${target}): missing environment variable(s): ${missing.join(", ")}.`);
    console.error("Add them in Vercel, Settings, Environment Variables, then redeploy.");
    process.exit(1);
  }
  console.log(`Deployment environment (${target}): required variables are set.`);
}
