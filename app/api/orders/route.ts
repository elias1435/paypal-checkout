import { NextResponse } from "next/server";
import { parseAmount } from "@/lib/config";
import { getSettings } from "@/lib/settings";
import { createOrder, logPayPalError } from "@/lib/paypal";
import { savePayment } from "@/lib/store";
import { clientIp, isCrossSite, rateLimit } from "@/lib/ratelimit";
import { parseCustomer } from "@/lib/request";

// PayPal: create an order (the browser then opens PayPal's own window).
export async function POST(req: Request) {
  if (isCrossSite(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!rateLimit(`order:${clientIp(req)}`, 10, 60_000))
    return NextResponse.json({ error: "יותר מדי בקשות, נסו שוב בעוד דקה" }, { status: 429 });

  const settings = await getSettings();
  if (!settings.paypalEnabled) return NextResponse.json({ error: "אמצעי התשלום אינו זמין" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const customer = parseCustomer(body);
  if ("error" in customer) return NextResponse.json({ error: customer.error }, { status: 400 });
  const amount = parseAmount(body.amount);
  if (!amount) return NextResponse.json({ error: "יש להזין סכום תקין" }, { status: 400 });

  try {
    const order = await createOrder(amount, settings.currency, customer.note || `תשלום ל-${settings.siteName}`);
    await savePayment({
      orderId: order.id,
      status: "CREATED",
      gateway: "paypal",
      amount,
      currency: settings.currency,
      ...customer,
      createdAt: new Date().toISOString(),
    });
    return NextResponse.json({ id: order.id });
  } catch (e) {
    await logPayPalError(e);
    return NextResponse.json({ error: "לא ניתן ליצור את התשלום, נסו שוב" }, { status: 502 });
  }
}
