self.addEventListener("push", (event) => {
  let tag = "new-store-request";
  try {
    const id = event.data?.json().id;
    if (typeof id === "string" && /^[a-f0-9-]{36}$/.test(id)) tag = id;
  } catch {
    // The lock-screen message remains generic even when payloads are invalid.
  }
  event.waitUntil(self.registration.showNotification("DavaKavach Store", {
    body: "New hold request · नया अनुरोध",
    tag,
    silent: false,
    icon: "/store-icon-192.png",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const counter = windows.find((client) => new URL(client.url).pathname === "/store");
    if (counter) return counter.focus();
    return self.clients.openWindow("/store");
  })());
});
