import { setTimeout as sleep } from "node:timers/promises";

const origin = new URL(process.env.SEARCH_WORKER_ORIGIN ?? "http://localhost:3000");
const secret = process.env.ADMIN_SECRET;
if (!secret || secret.length < 32) throw new Error("Set ADMIN_SECRET to the secret used by the web app");
if (origin.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)) {
  throw new Error("SEARCH_WORKER_ORIGIN must use HTTPS outside localhost");
}

const stop = new AbortController();
process.once("SIGTERM", () => stop.abort());
process.once("SIGINT", () => stop.abort());
const route = new URL("/api/internal/prescription-search", origin);

while (!stop.signal.aborted) {
  try {
    const result = await fetch(route, { method: "POST", redirect: "error", headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(55_000)]) });
    if (!result.ok) console.error(`Prescription search worker received HTTP ${result.status}`);
    await result.body?.cancel();
  } catch (error) {
    if (!stop.signal.aborted) console.error("Prescription search worker could not contact the app", error.name);
  }
  await sleep(3000, undefined, { signal: stop.signal }).catch(() => undefined);
}
