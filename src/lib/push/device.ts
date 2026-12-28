/** The alerts of this browser: what it can do, and turning them on and off. */

export type DeviceAlerts = "on" | "off" | "blocked" | "unsupported" | "needs-home-screen";

const ROUTE = "/api/me/push";

async function ask<T>(method: "GET" | "POST" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  const response = await fetch(ROUTE, {
    method,
    cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`alerts: ${response.status}`);
  return (await response.json()) as T;
}

/** An iPad says it is a Mac, but a Mac has no touch screen. */
function isAppleMobile(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function readDeviceAlerts(): Promise<DeviceAlerts> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    // Safari on iPhone gives alerts only to a site opened from the home screen.
    return isAppleMobile() ? "needs-home-screen" : "unsupported";
  }
  if (Notification.permission === "denied") return "blocked";
  const subscription = await currentSubscription();
  if (!subscription) return "off";
  return (await ask<{ on: boolean }>("PATCH", { endpoint: subscription.endpoint })).on ? "on" : "off";
}

/** Asks the person first: Safari shows its question only right after a tap. Throws when it fails. */
export async function turnAlertsOn(): Promise<DeviceAlerts> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const [{ key }, registration] = await Promise.all([
    ask<{ key: string }>("GET"),
    navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready),
  ]);
  // One left by another account, or made with an older key, is not used again.
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await ask("POST", subscription.toJSON());
  return "on";
}

/** Throws when it fails. */
export async function turnAlertsOff(): Promise<DeviceAlerts> {
  const subscription = await currentSubscription();
  if (subscription) {
    await ask("DELETE", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  return "off";
}
