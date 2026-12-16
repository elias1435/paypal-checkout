import { config, parseAmount } from "@/lib/config";
import { getNowSecrets } from "@/lib/nowpayments";
import { getSettings } from "@/lib/settings";
import { getPayment } from "@/lib/store";
import Checkout from "./Checkout";

export const dynamic = "force-dynamic";

// Optional prefill: https://yourdomain.com/?amount=50&desc=שיעור פרטי
// NOWPayments returns customers here with ?status=success&ref=<order> or ?status=cancel
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ amount?: string; desc?: string; status?: string; ref?: string }>;
}) {
  const sp = await searchParams;
  const { logoVersion, ...settings } = await getSettings();
  const now = await getNowSecrets();

  let returned: "success" | "completed" | "cancel" | null = sp.status === "cancel" ? "cancel" : null;
  if (sp.status === "success" && sp.ref && /^NP[0-9A-F]{16}$/.test(sp.ref)) {
    // Only the status is looked up — nothing about the customer is shown from the URL.
    const p = await getPayment(sp.ref).catch(() => undefined);
    if (p?.gateway === "nowpayments") returned = p.status === "COMPLETED" ? "completed" : "success";
  }

  return (
    <main className="wrap">
      <Checkout
        clientId={config.clientId}
        settings={settings}
        logoUrl={logoVersion ? `/api/logo?v=${logoVersion}` : null}
        initialAmount={parseAmount(sp.amount) ?? ""}
        description={(sp.desc ?? "").slice(0, 120)}
        paypalAvailable={settings.paypalEnabled && Boolean(config.clientId)}
        nowAvailable={settings.nowEnabled && Boolean(now.apiKey && now.ipnSecret)}
        returned={returned}
      />
    </main>
  );
}
