import { NextResponse } from "next/server";
import { appendErrorLog } from "@/lib/paypal";
import { getNowPayment, getNowSecrets, logNowError, mapNowStatus, verifyIpnSignature } from "@/lib/nowpayments";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { getSettings } from "@/lib/settings";
import { getPayment, savePayment } from "@/lib/store";

// Status order, so a late/duplicate callback can never move a payment backwards.
const RANK: Record<string, number> = { CREATED: 0, PENDING: 1, EXPIRED: 2, FAILED: 2, COMPLETED: 3, REFUNDED: 4 };

/**
 * NOWPayments server-to-server callback (IPN). Trust model:
 * 1. the body must carry a valid HMAC signature made with our IPN secret;
 * 2. the status is then re-read from NOWPayments' API with our API key;
 * 3. the paid amount/currency must match what this site asked for.
 */
export async function POST(req: Request) {
  if (!rateLimit(`ipn:${clientIp(req)}`, 120, 60_000)) return new NextResponse("Too many requests", { status: 429 });

  const raw = await req.text();
  if (raw.length > 100_000) return new NextResponse("Too large", { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return new NextResponse("Bad request", { status: 400 });
  }

  const orderId = String(body.order_id ?? "");
  const { apiKey, ipnSecret } = await getNowSecrets();
  if (!verifyIpnSignature(body, req.headers.get("x-nowpayments-sig") ?? "", ipnSecret)) {
    await appendErrorLog({ gateway: "nowpayments", step: "ipn", status: 401, code: "BAD_IPN_SIGNATURE", detail: "Callback signature did not match the IPN secret", orderId });
    return new NextResponse("Invalid signature", { status: 401 });
  }

  const payment = await getPayment(orderId);
  // Unknown orders (e.g. the admin connection test) are acknowledged and ignored.
  if (!payment || payment.gateway !== "nowpayments") return NextResponse.json({ ok: true });

  const settings = await getSettings();
  let data: Record<string, unknown> = body;
  if (body.payment_id) {
    try {
      data = await getNowPayment(settings.nowSandbox, apiKey, String(body.payment_id));
    } catch (e) {
      // Signature was valid, so fall back to the callback data, but record the problem.
      await logNowError(e, orderId);
    }
  }
  if (data.order_id !== undefined && String(data.order_id) !== orderId) {
    await appendErrorLog({ gateway: "nowpayments", step: "ipn", status: 409, code: "ORDER_MISMATCH", detail: `payment ${body.payment_id} belongs to ${data.order_id}`, orderId });
    return new NextResponse("Order mismatch", { status: 409 });
  }

  let { status, reason } = mapNowStatus(String(data.payment_status ?? ""));
  const paidAmount = Number(data.price_amount);
  const paidCurrency = String(data.price_currency ?? "").toUpperCase();
  if (status === "COMPLETED" && (paidAmount.toFixed(2) !== Number(payment.amount).toFixed(2) || paidCurrency !== payment.currency)) {
    status = "PENDING";
    reason = "NOW:AMOUNT_MISMATCH";
    await appendErrorLog({ gateway: "nowpayments", step: "ipn", status: 409, code: "AMOUNT_MISMATCH", detail: `expected ${payment.amount} ${payment.currency}, got ${data.price_amount} ${data.price_currency}`, orderId });
  }

  if ((RANK[status] ?? 0) < (RANK[payment.status] ?? 0)) return NextResponse.json({ ok: true });

  const actually = data.actually_paid ?? data.pay_amount;
  await savePayment({
    ...payment,
    status,
    error: reason,
    captureId: body.payment_id ? String(body.payment_id) : payment.captureId,
    payInfo: data.pay_currency ? `${actually ?? ""} ${String(data.pay_currency).toUpperCase()}`.trim() : payment.payInfo,
  });
  return NextResponse.json({ ok: true });
}
