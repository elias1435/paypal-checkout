// Helpers shared by the payment endpoints.

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

/** Customer fields from the checkout form (validated the same way for every gateway). */
export function parseCustomer(body: Record<string, unknown>) {
  const name = clean(body.name, 100);
  const email = clean(body.email, 200);
  const phone = clean(body.phone, 30);
  const note = clean(body.note, 300);
  if (!name) return { error: "יש להזין שם מלא" } as const;
  if (!EMAIL.test(email)) return { error: "יש להזין כתובת אימייל תקינה" } as const;
  return { name, email, phone: phone || undefined, note: note || undefined } as const;
}

/**
 * The public address of this site, for links that leave the site (NOWPayments return
 * and callback URLs). Behind Hostinger's proxy the Host header is internal, so prefer
 * the browser's Origin, then the proxy's forwarded headers.
 */
export function publicOrigin(req: Request): string {
  const ok = (o: string | null | undefined) => (o && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o) ? o : null);
  const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0].trim();
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || "https";
  return (
    ok(req.headers.get("origin")) ??
    ok(fwdHost ? `${fwdProto}://${fwdHost}` : null) ??
    new URL(req.url).origin
  );
}
