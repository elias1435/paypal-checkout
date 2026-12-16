import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { parseAmount } from "@/lib/config";
import { createInvoice, getNowSecrets, logNowError } from "@/lib/nowpayments";
import { clientIp, isCrossSite, rateLimit } from "@/lib/ratelimit";
import { parseCustomer, publicOrigin } from "@/lib/request";
import { getSettings } from "@/lib/settings";
import { savePayment } from "@/lib/store";

// NOWPayments: create a hosted invoice and return its URL; the browser goes there to pay.
export async function POST(req: Request) {
  if (isCrossSite(req)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!rateLimit(`order:${clientIp(req)}`, 10, 60_000))
    return NextResponse.json({ error: "יותר מדי בקשות, נסו שוב בעוד דקה" }, { status: 429 });

  const settings = await getSettings();
  const { apiKey, ipnSecret } = await getNowSecrets();
  if (!settings.nowEnabled || !apiKey || !ipnSecret)
    return NextResponse.json({ error: "אמצעי התשלום אינו זמין" }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const customer = parseCustomer(body);
  if ("error" in customer) return NextResponse.json({ error: customer.error }, { status: 400 });
  const amount = parseAmount(body.amount);
  if (!amount) return NextResponse.json({ error: "יש להזין סכום תקין" }, { status: 400 });

  const orderId = `NP${randomBytes(8).toString("hex").toUpperCase()}`;
  const base = { orderId, status: "CREATED", gateway: "nowpayments" as const, amount, currency: settings.currency, ...customer, createdAt: new Date().toISOString() };
  try {
    await savePayment(base);
    const inv = await createInvoice(settings.nowSandbox, apiKey, {
      amount,
      currency: settings.currency,
      orderId,
      description: customer.note || `תשלום ל-${settings.siteName}`,
      origin: publicOrigin(req),
      feePaidByUser: settings.nowFeePaidByUser,
    });
    await savePayment({ ...base, captureId: `INV-${inv.id}` });
    return NextResponse.json({ url: inv.invoiceUrl });
  } catch (e) {
    const logged = await logNowError(e, orderId);
    await savePayment({ ...base, status: "FAILED", error: logged.code }).catch(() => {});
    return NextResponse.json({ error: "לא ניתן ליצור את התשלום, נסו שוב" }, { status: 502 });
  }
}
