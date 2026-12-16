import { NextResponse } from "next/server";
import { appendErrorLog } from "@/lib/paypal";
import { getNowSecrets, verifyIpnSignature } from "@/lib/nowpayments";
import { isNowPaymentId, syncNowPayment } from "@/lib/nowpayments-sync";
import { clientIp, rateLimit } from "@/lib/ratelimit";
import { getPayment, savePayment } from "@/lib/store";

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
  const paymentId = String(body.payment_id ?? "");
  const payment = await getPayment(orderId).catch(() => undefined);
  const { ipnSecret } = await getNowSecrets();

  if (!verifyIpnSignature(body, req.headers.get("x-nowpayments-sig") ?? "", ipnSecret)) {
    await appendErrorLog({
      gateway: "nowpayments", step: "ipn", status: 401,
      code: ipnSecret ? "BAD_IPN_SIGNATURE" : "NO_IPN_SECRET",
      detail: ipnSecret ? "Callback signature did not match the IPN secret" : "Callback received but no IPN secret is saved",
      orderId,
    });
    // Remember NOWPayments' payment id (status unchanged) so the admin can re-check it
    // with the API later. Only fills an empty slot, so it can't overwrite a real id.
    if (payment?.gateway === "nowpayments" && payment.status !== "COMPLETED" && isNowPaymentId(paymentId) && !isNowPaymentId(payment.captureId))
      await savePayment({ ...payment, captureId: paymentId, error: "NOW:UNVERIFIED_IPN" }).catch(() => {});
    return new NextResponse("Invalid signature", { status: 401 });
  }

  // Unknown orders (e.g. the admin connection test) are acknowledged and ignored.
  if (!payment || payment.gateway !== "nowpayments" || !paymentId) return NextResponse.json({ ok: true });

  const r = await syncNowPayment(payment, paymentId, "ipn", body);
  if (!r.ok && r.code === "ORDER_MISMATCH") return new NextResponse("Order mismatch", { status: 409 });
  return NextResponse.json({ ok: true });
}
