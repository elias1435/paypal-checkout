// NOWPayments (crypto gateway; customers can also pay by card on NOWPayments' hosted page).
// Server-only. Keys are stored in the database, separately from the public settings,
// and are never sent to the browser.
import { createHmac, timingSafeEqual } from "crypto";
import { appendErrorLog } from "./paypal";
import { kvGet, kvSet } from "./store";

export type NowSecrets = { apiKey: string; ipnSecret: string };

export async function getNowSecrets(): Promise<NowSecrets> {
  try {
    const raw = await kvGet("nowpayments_secrets");
    const j = raw ? JSON.parse(raw) : {};
    return { apiKey: String(j.apiKey ?? ""), ipnSecret: String(j.ipnSecret ?? "") };
  } catch {
    return { apiKey: "", ipnSecret: "" };
  }
}

export async function setNowSecrets(s: NowSecrets) {
  await kvSet("nowpayments_secrets", JSON.stringify(s));
}

/** What the admin page may see of the stored keys. */
export function maskNow(s: NowSecrets) {
  return { apiKeyTail: s.apiKey ? s.apiKey.slice(-4) : "", ipnSecretSet: Boolean(s.ipnSecret) };
}

export const nowBase = (sandbox: boolean) =>
  sandbox ? "https://api-sandbox.nowpayments.io/v1" : "https://api.nowpayments.io/v1";

export class NowError extends Error {
  constructor(public step: string, public status: number, public code: string, public detail: string) {
    super(`NOWPayments ${step} failed (${status}) ${code}: ${detail}`);
  }
}

async function request(sandbox: boolean, apiKey: string, step: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${nowBase(sandbox)}${path}`, {
    ...init,
    headers: { "x-api-key": apiKey, "Content-Type": "application/json", ...(init.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String(j.code ?? j.error ?? `HTTP_${res.status}`);
    const detail = String(j.message ?? j.msg ?? JSON.stringify(j)).slice(0, 300);
    throw new NowError(step, res.status, code, detail);
  }
  return j;
}

export async function createInvoice(
  sandbox: boolean,
  apiKey: string,
  p: { amount: string; currency: string; orderId: string; description: string; origin: string; feePaidByUser: boolean }
): Promise<{ id: string; invoiceUrl: string }> {
  const j = await request(sandbox, apiKey, "invoice", "/invoice", {
    method: "POST",
    body: JSON.stringify({
      price_amount: Number(p.amount),
      price_currency: p.currency.toLowerCase(),
      order_id: p.orderId,
      order_description: p.description.slice(0, 200),
      ipn_callback_url: `${p.origin}/api/nowpayments/ipn`,
      success_url: `${p.origin}/?status=success&ref=${encodeURIComponent(p.orderId)}`,
      cancel_url: `${p.origin}/?status=cancel`,
      is_fee_paid_by_user: p.feePaidByUser,
    }),
  });
  const invoiceUrl = String(j.invoice_url ?? "");
  // Only ever redirect customers to NOWPayments itself.
  if (!/^https:\/\/([a-z0-9-]+\.)*nowpayments\.io\//i.test(invoiceUrl))
    throw new NowError("invoice", 200, "BAD_INVOICE_URL", invoiceUrl.slice(0, 120));
  return { id: String(j.id), invoiceUrl };
}

/** Authoritative status straight from NOWPayments (not from the callback body). */
export function getNowPayment(sandbox: boolean, apiKey: string, paymentId: string) {
  return request(sandbox, apiKey, "status", `/payment/${encodeURIComponent(paymentId)}`, { method: "GET" });
}

// ---------- IPN signature ----------
function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === "object")
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]));
  return v;
}

const hmacHex = (secret: string, data: string) => createHmac("sha512", secret).update(data).digest("hex");

function sameHex(a: string, b: string) {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b.toLowerCase(), "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Verifies the x-nowpayments-sig header: HMAC-SHA512 (hex) of the JSON body with keys
 * sorted, keyed with the IPN secret. Both the recursive-sort form and the older
 * top-level-sort form from NOWPayments' samples are accepted.
 */
export function verifyIpnSignature(body: Record<string, unknown>, signature: string, ipnSecret: string): boolean {
  if (!signature || !ipnSecret) return false;
  const candidates = [JSON.stringify(sortDeep(body)), JSON.stringify(body, Object.keys(body).sort())];
  return candidates.some((c) => sameHex(hmacHex(ipnSecret, c), signature));
}

// ---------- Status mapping ----------
/** Maps a NOWPayments payment_status to our status (+ reason shown in the admin). */
export function mapNowStatus(s: string): { status: string; reason?: string } {
  switch (s) {
    case "finished":
      return { status: "COMPLETED" };
    case "partially_paid":
      return { status: "PENDING", reason: "NOW:partially_paid" };
    case "waiting":
    case "confirming":
    case "confirmed":
    case "sending":
      return { status: "PENDING", reason: `NOW:${s}` };
    case "failed":
      return { status: "FAILED", reason: "NOW:failed" };
    case "expired":
      return { status: "EXPIRED", reason: "NOW:expired" };
    case "refunded":
      return { status: "REFUNDED", reason: "NOW:refunded" };
    default:
      return { status: "PENDING", reason: `NOW:${s || "unknown"}` };
  }
}

export async function logNowError(e: unknown, orderId?: string) {
  console.error(e);
  return appendErrorLog(
    e instanceof NowError
      ? { gateway: "nowpayments", step: e.step, status: e.status, code: e.code, detail: e.detail, orderId }
      : { gateway: "nowpayments", step: "network", status: 0, code: "NETWORK_ERROR", detail: String((e as Error)?.message ?? e), orderId }
  );
}

/** Admin connection check: API reachable, key valid, and a test invoice in the shop currency. */
export async function runNowCheck(sandbox: boolean, currency: string, origin: string) {
  const steps: { name: string; ok: boolean; info: string; code?: string }[] = [];
  const { apiKey, ipnSecret } = await getNowSecrets();
  if (!apiKey) return [{ name: "key", ok: false, info: "", code: "NO_API_KEY" }];
  try {
    const j = await request(sandbox, apiKey, "status", "/status", { method: "GET" });
    steps.push({ name: "status", ok: true, info: `API: ${j.message ?? "OK"} (${sandbox ? "sandbox" : "live"})` });
  } catch (e) {
    const err = e instanceof NowError ? e : null;
    steps.push({ name: "status", ok: false, info: err ? `${err.code}: ${err.detail}` : String(e), code: err?.code ?? "NETWORK_ERROR" });
    return steps;
  }
  try {
    const inv = await createInvoice(sandbox, apiKey, {
      amount: "10.00", currency, orderId: `TEST-${Date.now()}`, description: "Connection test - do not pay",
      origin, feePaidByUser: false,
    });
    steps.push({ name: "invoice", ok: true, info: `Invoice ${inv.id}` });
  } catch (e) {
    const err = e instanceof NowError ? e : null;
    steps.push({ name: "invoice", ok: false, info: err ? `${err.code}: ${err.detail}` : String(e), code: err?.code ?? "NETWORK_ERROR" });
  }
  steps.push({ name: "ipn", ok: Boolean(ipnSecret), info: "", code: ipnSecret ? undefined : "NO_IPN_SECRET" });
  return steps;
}
