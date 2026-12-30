// Shows the alerts of Nirlo when no page is open (src/lib/push/alerts.ts writes them).
// It keeps no page and answers no request: the site loads as if it were not here.

self.addEventListener("push", (event) => {
  let alert;
  try {
    alert = event.data.json();
  } catch {
    return; // Not from Nirlo: the test button of the browser's tools sends no such text.
  }
  const { title, body, url, tag } = alert;
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: "/icon-192.png",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
