"use client";

export type DownloadProblem = "limited" | "failed";

/** Saves the user's data as a file. Returns what to show when it did not work. */
export async function downloadData(): Promise<DownloadProblem | null> {
  try {
    const response = await fetch("/api/me/export", { cache: "no-store" });
    if (!response.ok) return response.status === 429 ? "limited" : "failed";
    // Read to the end first: a download that breaks on the way saves no file.
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `nirlo-data-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return null;
  } catch {
    return "failed";
  }
}
