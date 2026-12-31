/** Whether this site can publish to GitHub, for the signed-in user. False when it cannot be known. */
export async function isGithubPublishingOn(): Promise<boolean> {
  try {
    const response = await fetch("/api/github/status");
    if (!response.ok) return false;
    const { configured } = (await response.json()) as { configured?: boolean };
    return configured === true;
  } catch {
    return false;
  }
}
