// Applies a NOWPayments payment status to one of our orders. Used by the IPN callback
// and by the admin "check status" button, so both go through the same checks.
import { getNowPayment, getNowSecrets, logNowError, mapNowStatus } from "./nowpayments";
import { appendErrorLog } from "./paypal";
import { getSettings } from "./settings";
import { Payment, savePayment } from "./store";

// Status order, so a late/duplicate update can never move a payment backwards.
const RANK: Record<string, number> = { CREATED: 0, PENDING: 1, EXPIRED: 2, FAILED: 2, COMPLETED: 3, REFUNDED: 4 };

/** NOWPayments payment ids are numeric; ours start with "INV-" until the first callback. */
export const isNowPaymentId = (v: string | undefined): v is string => Boolean(v && /^\d{1,30}$/.test(v));

export type SyncResult = { ok: true; status: string } | { ok: false; code: string; httpStatus: number };

/**
 * Re-reads the payment from the NOWPayments API (the source of truth) and updates the order.
 * `fallback` is used only if the API can't be reached and the data came from a signed callback.
 */
export async function syncNowPayment(
  payment: Payment,
  paymentId: string,
  step: "ipn" | "status",
  fallback?: Record<string, unknown>
): Promise<SyncResult> {
  const orderId = payment.orderId;
  const settings = await getSettings();
  const { apiKey } = await getNowSecrets();

  let data: Record<string, unknown>;
  try {
    data = await getNowPayment(settings.nowSandbox, apiKey, paymentId);
  } catch (e) {
    const logged = await logNowError(e, orderId);
    if (!fallback) return { ok: false, code: logged.code, httpStatus: 502 };
    data = fallback;
  }

  if (data.order_id !== undefined && String(data.order_id) !== orderId) {
    await appendErrorLog({ gateway: "nowpayments", step, status: 409, code: "ORDER_MISMATCH", detail: `payment ${paymentId} belongs to ${data.order_id}`, orderId });
    return { ok: false, code: "ORDER_MISMATCH", httpStatus: 409 };
  }

  let { status, reason } = mapNowStatus(String(data.payment_status ?? ""));
  const paidAmount = Number(data.price_amount);
  const paidCurrency = String(data.price_currency ?? "").toUpperCase();
  if (status === "COMPLETED" && (paidAmount.toFixed(2) !== Number(payment.amount).toFixed(2) || paidCurrency !== payment.currency)) {
    status = "PENDING";
    reason = "NOW:AMOUNT_MISMATCH";
    await appendErrorLog({ gateway: "nowpayments", step, status: 409, code: "AMOUNT_MISMATCH", detail: `expected ${payment.amount} ${payment.currency}, got ${data.price_amount} ${data.price_currency}`, orderId });
  }

  if ((RANK[status] ?? 0) < (RANK[payment.status] ?? 0)) return { ok: true, status: payment.status };

  const actually = data.actually_paid ?? data.pay_amount;
  await savePayment({
    ...payment,
    status,
    error: reason,
    captureId: paymentId,
    payInfo: data.pay_currency ? `${actually ?? ""} ${String(data.pay_currency).toUpperCase()}`.trim() : payment.payInfo,
  });
  return { ok: true, status };
}
