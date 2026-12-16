import { NextResponse } from "next/server";
import { guardAdmin } from "@/lib/admin-api";
import { isNowPaymentId, syncNowPayment } from "@/lib/nowpayments-sync";
import { explain } from "@/lib/paypal";
import { getPayment } from "@/lib/store";

// Admin "check status": ask NOWPayments directly about one payment and update it.
export async function POST(req: Request) {
  const denied = await guardAdmin(req, { json: true });
  if (denied) return denied;
  const { orderId } = await req.json().catch(() => ({}));
  const payment = await getPayment(String(orderId ?? "")).catch(() => undefined);
  if (!payment || payment.gateway !== "nowpayments") return NextResponse.json({ error: "התשלום לא נמצא" }, { status: 404 });
  if (!isNowPaymentId(payment.captureId))
    return NextResponse.json({ error: "עדיין לא התקבל מספר תשלום מ-NOWPayments עבור הזמנה זו. בדקו בלוח הבקרה של NOWPayments." }, { status: 400 });

  const r = await syncNowPayment(payment, payment.captureId, "status");
  if (!r.ok) return NextResponse.json({ error: explain(r.code) ?? r.code }, { status: r.httpStatus });
  return NextResponse.json({ ok: true, status: r.status });
}
