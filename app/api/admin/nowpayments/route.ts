import { NextResponse } from "next/server";
import { guardAdmin } from "@/lib/admin-api";
import { checkCredentials, currentAdminUser } from "@/lib/auth";
import { getNowSecrets, maskNow, setNowSecrets } from "@/lib/nowpayments";
import { clientIp, rateLimit } from "@/lib/ratelimit";

/**
 * Save the NOWPayments API key / IPN secret. Requires the admin password again:
 * whoever controls these keys controls where crypto payments go.
 * An empty field keeps the stored value.
 */
export async function POST(req: Request) {
  const denied = await guardAdmin(req, { json: true });
  if (denied) return denied;
  if (!rateLimit(`nowkeys:${clientIp(req)}`, 10, 15 * 60_000))
    return NextResponse.json({ error: "יותר מדי ניסיונות, נסו שוב בעוד 15 דקות" }, { status: 429 });

  const body = await req.json().catch(() => ({}));
  if (!(await checkCredentials(await currentAdminUser(), String(body.currentPassword ?? ""))))
    return NextResponse.json({ error: "סיסמת המנהל שגויה" }, { status: 400 });

  const clean = (v: unknown) => String(v ?? "").trim();
  const apiKey = clean(body.apiKey);
  const ipnSecret = clean(body.ipnSecret);
  if (apiKey.length > 200 || ipnSecret.length > 200 || /\s/.test(apiKey + ipnSecret))
    return NextResponse.json({ error: "ערך לא תקין" }, { status: 400 });

  const current = await getNowSecrets();
  const next = { apiKey: apiKey || current.apiKey, ipnSecret: ipnSecret || current.ipnSecret };
  try {
    await setNowSecrets(next);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "השמירה נכשלה (בעיה במסד הנתונים)" }, { status: 500 });
  }
  return NextResponse.json({ ok: true, ...maskNow(next), savedApiKey: Boolean(apiKey), savedIpnSecret: Boolean(ipnSecret) });
}
