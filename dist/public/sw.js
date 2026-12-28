// GoldenLife service worker — handles web push and notification clicks
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

function toSafeUrl(raw) {
  try {
    const resolved = new URL(raw || "/", self.location.origin);
    if (resolved.origin !== self.location.origin) {
      return self.location.origin + "/";
    }
    return resolved.href;
  } catch (_e) {
    return self.location.origin + "/";
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_e) {
    data = { title: "GoldenLife", body: event.data ? event.data.text() : "" };
  }
  const title = data.title || "GoldenLife";
  const options = {
    body: data.body || "",
    icon: data.icon || "/api/branding/icon/192.png",
    badge: data.badge || "/api/branding/icon/192.png",
    tag: data.tag || undefined,
    data: { url: toSafeUrl(data.url) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = toSafeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      for (const client of list) {
        if ("focus" in client) {
          if ("navigate" in client) {
            try {
              await client.navigate(targetUrl);
            } catch (_e) {
              // Some browsers disallow navigating an unfocused client
            }
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
