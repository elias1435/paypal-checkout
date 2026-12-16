import { NextResponse } from "next/server";
import { guardAdmin } from "@/lib/admin-api";
import { runNowCheck } from "@/lib/nowpayments";
import { explain } from "@/lib/paypal";
import { publicOrigin } from "@/lib/request";
import { getSettings } from "@/lib/settings";

export async function POST(req: Request) {
  const denied = await guardAdmin(req, { json: true });
  if (denied) return denied;
  const s = await getSettings();
  const steps = await runNowCheck(s.nowSandbox, s.currency, publicOrigin(req));
  return NextResponse.json({ steps: steps.map((x) => ({ ...x, explanation: x.code ? explain(x.code) : null })) });
}
