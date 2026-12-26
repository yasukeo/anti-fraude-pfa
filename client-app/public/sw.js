/* Service worker de l'application client : réception des alertes d'urgence (Web Push).
   Il s'exécute même lorsque l'application est fermée. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Alerte de sécurité", body: event.data ? event.data.text() : "" };
  }
  const title = (data.urgent ? "🚨 " : "") + (data.title || "Alerte de sécurité");
  const options = {
    body: data.body || "Une opération inhabituelle a été détectée sur votre compte.",
    icon: "/icon-192.png",
    badge: "/badge-96.png",
    tag: data.ref || "alerte-securite",
    renotify: true,
    requireInteraction: true,          // reste affichée jusqu'à une action du client
    vibrate: [500, 200, 500, 200, 900], // vibration insistante (Android)
    timestamp: Date.now(),
    data: { url: data.url || "/" },
    actions: [{ action: "verifier", title: "Vérifier maintenant" }],
  };
  event.waitUntil(
    self.registration.showNotification(title, options).then(() =>
      // prévient les onglets ouverts pour afficher l'alerte en plein écran
      self.clients.matchAll({ type: "window" }).then((list) =>
        list.forEach((c) => c.postMessage({ type: "alerte-urgente", ref: data.ref })),
      ),
    ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
