"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";

async function updateSubscription(method: "POST" | "DELETE", data: object) {
  const result = await fetch("/api/store/push", {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  if (!result.ok) {
    const data = await result.json().catch(() => null);
    throw new Error(data?.error?.message_en ?? "Could not save the notification subscription.");
  }
}

export async function disableStorePush() {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/store");
  const subscription = await registration?.pushManager?.getSubscription();
  if (!subscription) return;
  // Stop delivery on this device even if the database is temporarily unreachable.
  try {
    await updateSubscription("DELETE", { endpoint: subscription.endpoint });
  } finally {
    await subscription.unsubscribe();
  }
}

function usesKey(subscription: PushSubscription, publicKey: string) {
  const key = subscription.options.applicationServerKey;
  const expected = atob(publicKey.replace(/-/g, "+").replace(/_/g, "/"));
  return key !== null && Array.from(new Uint8Array(key), (byte) => String.fromCharCode(byte)).join("") === expected;
}

export default function PushToggle() {
  const [enabled, setEnabled] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const supported = typeof window !== "undefined" && window.isSecureContext &&
    "Notification" in window && "serviceWorker" in navigator && "PushManager" in window;

  useEffect(() => {
    if (!supported) return;
    void fetch("/api/store/push").then(async (response) => {
      if (response.ok) setPublicKey((await response.json()).public_key);
    }).catch(() => undefined);
  }, [supported]);

  useEffect(() => {
    if (!supported) return;
    void navigator.serviceWorker.getRegistration("/store").then(async (registration) => {
      const existing = await registration?.pushManager.getSubscription();
      setEnabled(!!existing && (!publicKey || usesKey(existing, publicKey)));
    }).catch(() => undefined);
  }, [supported, publicKey]);

  async function toggle() {
    setBusy(true);
    setMessage("");
    try {
      if (enabled) {
        await disableStorePush();
        setEnabled(false);
        return;
      }
      if (!publicKey) return;
      if (await Notification.requestPermission() !== "granted") {
        setMessage("Allow notifications in your phone settings and try again.");
        return;
      }
      const registration = await navigator.serviceWorker.register("/store-sw.js", { scope: "/" });
      const worker = await navigator.serviceWorker.ready;
      let existing = await worker.pushManager.getSubscription();
      if (existing && !usesKey(existing, publicKey)) {
        await disableStorePush();
        existing = null;
      }
      const subscription = existing ?? await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: publicKey,
      });
      try {
        await updateSubscription("POST", subscription.toJSON());
      } catch (error) {
        if (!existing) await subscription.unsubscribe();
        throw error;
      }
      setEnabled(true);
      setMessage("Phone notifications enabled.");
    } catch (error) {
      if (error instanceof DOMException) {
        setMessage("The browser could not subscribe this device. Try the secure store link in Chrome on Android.");
      } else {
        setMessage(error instanceof Error ? error.message : "Could not update phone notifications.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (!publicKey && !enabled) return null;
  return <>
    <button className="secondary" disabled={busy} onClick={() => void toggle()}>
      {enabled ? <BellOff size={18} aria-hidden="true" /> : <Bell size={18} aria-hidden="true" />}
      {enabled ? "Turn off phone alerts · फ़ोन अलर्ट बंद" : "Phone alerts · फ़ोन अलर्ट"}
    </button>
    {message && <span className="status-text" role="status">{message}</span>}
  </>;
}
