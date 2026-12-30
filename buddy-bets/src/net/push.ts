import { ask, currentSocial } from "./social.ts";

/** What this browser can do about alerts. "install" is an iPhone or iPad where the app has to be on the Home Screen first. */
export type PushState = "unsupported" | "install" | "off" | "on" | "blocked";
const ios = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = (): boolean => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const able = (): boolean => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function pushState(): Promise<PushState> {
  if (!able()) return ios() && !installed() ? "install" : "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  const r = await navigator.serviceWorker.getRegistration();
  return r && (await r.pushManager.getSubscription()) ? "on" : "off";
}
const bytes = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Call from a tap. The browser's own question comes after the person has asked for alerts. */
export async function turnOn(): Promise<void> {
  const key = currentSocial().pushKey;
  if (!key) throw new Error("Alerts aren't set up on this site yet.");
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Your browser didn't allow alerts. Your inbox still works.");
  const r = await navigator.serviceWorker.ready;
  const old = await r.pushManager.getSubscription();
  // One made for an earlier key can't be used.
  if (old) await old.unsubscribe();
  const s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  const j = s.toJSON();
  try { await ask("push_on", { endpoint: j.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth }); } catch (e) { await s.unsubscribe(); throw e; }
}
export async function turnOff(): Promise<void> {
  const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!s) return;
  await ask("push_off", { endpoint: s.endpoint }).catch(() => {});
  await s.unsubscribe();
}
/** Signing out also cuts this browser off, so the next person here doesn't get your alerts. */
export async function dropPush(): Promise<void> { try { if (able()) await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe(); } catch { /* the server has already dropped it */ } }
