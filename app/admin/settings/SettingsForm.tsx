"use client";

import { useEffect, useRef, useState } from "react";
import { CURRENCIES, DEFAULT_SETTINGS, Settings, TEXT_FIELDS, TextKey } from "@/lib/settings-schema";
import BrandHeader from "../../BrandHeader";

type Props = {
  initial: Settings; initialLogoVersion: string | null; adminUser: string; usingEnvLogin: boolean;
  nowKeys: { apiKeyTail: string; ipnSecretSet: boolean }; paypalConfigured: boolean;
};
type Toast = { kind: "ok" | "err"; msg: string } | null;

const CURRENCY_NAMES: Record<string, string> = { ILS: "₪ שקל", USD: "$ דולר", EUR: "€ אירו", GBP: "£ ליש\"ט" };
const LOGO_MODES = [
  { value: "icon", title: "לוגו קטן", desc: "הלוגו מעל שם האתר" },
  { value: "banner", title: "תמונה מלאה", desc: "התמונה ממלאת את כל הכותרת" },
  { value: "none", title: "ללא לוגו", desc: "רק שם האתר" },
] as const;

async function send(url: string, init: RequestInit) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "השמירה נכשלה");
  return data;
}

export default function SettingsForm({ initial, initialLogoVersion, adminUser, usingEnvLogin, nowKeys: initialKeys, paypalConfigured }: Props) {
  const [nowKeys, setNowKeys] = useState(initialKeys);
  const [keyForm, setKeyForm] = useState({ apiKey: "", ipnSecret: "", currentPassword: "" });
  const [ipnUrl, setIpnUrl] = useState("/api/nowpayments/ipn");
  useEffect(() => setIpnUrl(`${window.location.origin}/api/nowpayments/ipn`), []);
  const [s, setS] = useState<Settings>(initial);
  const [logoVersion, setLogoVersion] = useState(initialLogoVersion);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const [account, setAccount] = useState({ newUser: adminUser, newPassword: "", confirm: "", currentPassword: "" });
  const fileRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const notify = (kind: "ok" | "err", msg: string) => {
    setToast({ kind, msg });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  };
  const update = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((prev) => ({ ...prev, [k]: v }));
  const setText = (k: TextKey, v: string) => setS((prev) => ({ ...prev, texts: { ...prev.texts, [k]: v } }));
  const logoUrl = logoVersion ? `/api/logo?v=${logoVersion}` : null;

  async function save() {
    if (keyForm.apiKey || keyForm.ipnSecret) notify("err", "שימו לב: מפתחות NOWPayments לא נשמרים כאן – לחצו \"שמירת מפתחות\"");
    setSaving(true);
    try {
      const data = await send("/api/admin/settings", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s),
      });
      setS(data.settings);
      notify("ok", "ההגדרות נשמרו");
    } catch (e) {
      notify("err", (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function uploadLogo(file: File) {
    if (file.size > 2 * 1024 * 1024) return notify("err", "הקובץ גדול מ-2MB");
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("logo", file);
      const data = await send("/api/admin/logo", { method: "POST", body: fd });
      setLogoVersion(data.logoVersion);
      notify("ok", "הלוגו הועלה");
    } catch (e) {
      notify("err", (e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function removeLogo() {
    if (!confirm("למחוק את הלוגו?")) return;
    try {
      await send("/api/admin/logo", { method: "DELETE" });
      setLogoVersion(null);
      notify("ok", "הלוגו נמחק");
    } catch (e) {
      notify("err", (e as Error).message);
    }
  }

  async function saveNowKeys(e: React.FormEvent) {
    e.preventDefault();
    if (!keyForm.apiKey && !keyForm.ipnSecret) return notify("err", "הזינו API Key או IPN Secret");
    try {
      const data = await send("/api/admin/nowpayments", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(keyForm),
      });
      setNowKeys({ apiKeyTail: data.apiKeyTail, ipnSecretSet: data.ipnSecretSet });
      setKeyForm({ apiKey: "", ipnSecret: "", currentPassword: "" });
      const saved = [data.savedApiKey && "API Key", data.savedIpnSecret && "IPN Secret"].filter(Boolean).join(" + ");
      notify("ok", `נשמר: ${saved}${data.ipnSecretSet ? "" : " · שימו לב: IPN Secret עדיין חסר"}`);
    } catch (e) {
      notify("err", (e as Error).message);
    }
  }

  async function saveAccount(e: React.FormEvent) {
    e.preventDefault();
    if (account.newPassword !== account.confirm) return notify("err", "הסיסמאות החדשות אינן תואמות");
    try {
      await send("/api/admin/account", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: account.currentPassword, newUser: account.newUser, newPassword: account.newPassword }),
      });
      setAccount({ ...account, newPassword: "", confirm: "", currentPassword: "" });
      notify("ok", "פרטי ההתחברות עודכנו");
    } catch (e) {
      notify("err", (e as Error).message);
    }
  }

  return (
    <div className="settings">
      {/* ---------- Branding ---------- */}
      <section className="panel">
        <h2>מיתוג</h2>
        <div className="settings-grid">
          <div>
            <div className="field">
              <label htmlFor="siteName">שם האתר</label>
              <input id="siteName" value={s.siteName} maxLength={80} onChange={(e) => update("siteName", e.target.value)} />
            </div>
            <label className="check-row">
              <input type="checkbox" checked={s.showSiteName} onChange={(e) => update("showSiteName", e.target.checked)} />
              הצג את שם האתר בכותרת
            </label>
            <div className="field">
              <label htmlFor="subtitle">כותרת משנה <span className="opt">(לא חובה)</span></label>
              <input id="subtitle" value={s.subtitle} maxLength={120} placeholder="לדוגמה: הפקות קולנוע וטלוויזיה"
                onChange={(e) => update("subtitle", e.target.value)} />
            </div>

            <label>לוגו</label>
            <div className="logo-row">
              <div className="logo-thumb">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {logoUrl ? <img src={logoUrl} alt="לוגו" /> : <span className="hint">אין לוגו</span>}
              </div>
              <div className="logo-actions">
                <button type="button" className="btn btn-outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
                  {uploading ? "מעלה..." : logoUrl ? "החלפת תמונה" : "העלאת תמונה"}
                </button>
                {logoUrl && <button type="button" className="btn btn-outline danger" onClick={removeLogo}>מחיקה</button>}
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
                  onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
              </div>
            </div>
            <p className="hint">PNG, JPG או WEBP, עד 2MB. התמונה נשמרת במסד הנתונים מיד.</p>

            <label>תצוגת הלוגו</label>
            <div className="mode-grid">
              {LOGO_MODES.map((m) => (
                <label key={m.value} className={`mode ${s.logoMode === m.value ? "on" : ""}`}>
                  <input type="radio" name="logoMode" value={m.value} checked={s.logoMode === m.value}
                    onChange={() => setS((prev) => ({ ...prev, logoMode: m.value, showSiteName: m.value === "banner" ? false : prev.showSiteName }))} />
                  <b>{m.title}</b>
                  <span>{m.desc}</span>
                </label>
              ))}
            </div>

            <div className="color-row">
              <div className="field">
                <label htmlFor="colorFrom">צבע ראשי</label>
                <input id="colorFrom" type="color" value={s.colorFrom} onChange={(e) => update("colorFrom", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="colorTo">צבע משני</label>
                <input id="colorTo" type="color" value={s.colorTo} onChange={(e) => update("colorTo", e.target.value)} />
              </div>
              <button type="button" className="link-btn" onClick={() => setS((p) => ({ ...p, colorFrom: DEFAULT_SETTINGS.colorFrom, colorTo: DEFAULT_SETTINGS.colorTo }))}>
                איפוס צבעים
              </button>
            </div>
          </div>

          <div className="preview">
            <span className="hint">תצוגה מקדימה</span>
            <div className="card preview-card" style={{ "--accent": s.colorFrom, "--accent-2": s.colorTo } as React.CSSProperties}>
              <BrandHeader settings={s} logoUrl={logoUrl} />
              <div className="secure">{s.texts.secureBadge}</div>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- Payment ---------- */}
      <section className="panel">
        <h2>תשלום</h2>
        <div className="settings-grid">
          <div className="field">
            <label htmlFor="currency">מטבע</label>
            <select id="currency" value={s.currency} onChange={(e) => update("currency", e.target.value as Settings["currency"])}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{CURRENCY_NAMES[c]} ({c})</option>)}
            </select>
          </div>
          <label className="check-row" style={{ alignSelf: "end" }}>
            <input type="checkbox" checked={s.showPhone} onChange={(e) => update("showPhone", e.target.checked)} />
            הצג שדה טלפון בטופס
          </label>
        </div>
      </section>

      {/* ---------- Payment methods ---------- */}
      <section className="panel">
        <h2>אמצעי תשלום</h2>
        <p className="hint" style={{ marginTop: -8 }}>כשיותר מאמצעי אחד פעיל, הלקוח בוחר ביניהם בעמוד התשלום. שינויי הפעלה נשמרים בכפתור "שמירת הגדרות".</p>
        <div className="gateways">
          <div className={`gateway ${s.paypalEnabled ? "on" : ""}`}>
            <label className="check-row">
              <input type="checkbox" checked={s.paypalEnabled} onChange={(e) => update("paypalEnabled", e.target.checked)} />
              <b>PayPal</b> <span className="hint">– PayPal וכרטיס אשראי</span>
            </label>
            <p className={paypalConfigured ? "hint" : "notice"}>
              {paypalConfigured
                ? "המפתחות מוגדרים במשתני הסביבה בשרת. בדיקת חיבור: לשונית \"בדיקת תשלומים\"."
                : "חסרים NEXT_PUBLIC_PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET במשתני הסביבה – PayPal לא יוצג ללקוחות."}
            </p>
          </div>

          <div className={`gateway ${s.nowEnabled ? "on" : ""}`}>
            <label className="check-row">
              <input type="checkbox" checked={s.nowEnabled} onChange={(e) => update("nowEnabled", e.target.checked)} />
              <b>NOWPayments</b> <span className="hint">– כרטיס אשראי / קריפטו, הכסף מתקבל בקריפטו</span>
            </label>
            <label className="check-row">
              <input type="checkbox" checked={s.nowSandbox} onChange={(e) => update("nowSandbox", e.target.checked)} />
              מצב Sandbox (בדיקות – דורש חשבון sandbox נפרד ב-NOWPayments)
            </label>
            <label className="check-row">
              <input type="checkbox" checked={s.nowFeePaidByUser} onChange={(e) => update("nowFeePaidByUser", e.target.checked)} />
              הלקוח משלם את עמלת NOWPayments
            </label>

            <form className="keys" onSubmit={saveNowKeys} autoComplete="off">
              <div className="field">
                <label htmlFor="nowApiKey">API Key {nowKeys.apiKeyTail && <span className="opt">(שמור: ••••{nowKeys.apiKeyTail})</span>}</label>
                <input id="nowApiKey" name="np-api-key" dir="ltr" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder={nowKeys.apiKeyTail ? "השאירו ריק כדי לא לשנות" : "הדביקו כאן"}
                  value={keyForm.apiKey} onChange={(e) => setKeyForm({ ...keyForm, apiKey: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="nowIpn">IPN Secret {nowKeys.ipnSecretSet && <span className="opt">(שמור)</span>}</label>
                <input id="nowIpn" name="np-ipn-secret" dir="ltr" autoComplete="off" spellCheck={false} data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder={nowKeys.ipnSecretSet ? "השאירו ריק כדי לא לשנות" : "הדביקו כאן"}
                  value={keyForm.ipnSecret} onChange={(e) => setKeyForm({ ...keyForm, ipnSecret: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="nowPw">סיסמת מנהל לאישור <span className="req">*</span></label>
                <input id="nowPw" type="password" dir="ltr" required autoComplete="current-password"
                  value={keyForm.currentPassword} onChange={(e) => setKeyForm({ ...keyForm, currentPassword: e.target.value })} />
              </div>
              <div><button className="btn btn-outline" type="submit">שמירת מפתחות</button></div>
            </form>
            {(keyForm.apiKey || keyForm.ipnSecret) && (
              <p className="notice">המפתחות עוד לא נשמרו – הזינו סיסמת מנהל ולחצו &quot;שמירת מפתחות&quot;. הכפתור &quot;שמירת הגדרות&quot; לא שומר מפתחות.</p>
            )}
            <div className="field">
              <label>כתובת IPN (להדבקה בלוח הבקרה של NOWPayments)</label>
              <div className="copy-row">
                <input readOnly dir="ltr" value={ipnUrl} onFocus={(e) => e.target.select()} />
                <button type="button" className="btn btn-outline" onClick={() => navigator.clipboard?.writeText(ipnUrl).then(() => notify("ok", "הועתק"))}>העתקה</button>
              </div>
            </div>
            {s.nowEnabled && (!nowKeys.apiKeyTail || !nowKeys.ipnSecretSet) && (
              <p className="notice">NOWPayments מסומן כפעיל אבל חסרים API Key או IPN Secret – הוא לא יוצג ללקוחות עד שישמרו.</p>
            )}
          </div>
        </div>
      </section>

      {/* ---------- Texts ---------- */}
      <section className="panel">
        <div className="panel-head">
          <h2>טקסטים בטופס</h2>
          <button type="button" className="link-btn" onClick={() => confirm("לאפס את כל הטקסטים לברירת המחדל?") && update("texts", DEFAULT_SETTINGS.texts)}>
            איפוס לברירת מחדל
          </button>
        </div>
        <div className="texts-grid">
          {TEXT_FIELDS.map((f) => (
            <div className="field" key={f.key}>
              <label htmlFor={`t-${f.key}`}>{f.label}</label>
              <input id={`t-${f.key}`} value={s.texts[f.key]} maxLength={300} placeholder={f.def}
                onChange={(e) => setText(f.key, e.target.value)} />
            </div>
          ))}
        </div>
      </section>

      <div className="save-bar">
        <button type="button" className="btn" disabled={saving} onClick={save}>{saving ? "שומר..." : "שמירת הגדרות"}</button>
      </div>

      {/* ---------- Account ---------- */}
      <section className="panel">
        <h2>פרטי התחברות</h2>
        {usingEnvLogin && (
          <p className="notice">כרגע ההתחברות מתבססת על ADMIN_USER / ADMIN_PASSWORD ממשתני הסביבה. אחרי שמירה כאן, הפרטים החדשים יחליפו אותם.</p>
        )}
        <form className="settings-grid" onSubmit={saveAccount} autoComplete="off">
          <div className="field">
            <label htmlFor="newUser">שם משתמש</label>
            <input id="newUser" dir="ltr" required minLength={3} autoComplete="username" value={account.newUser}
              onChange={(e) => setAccount({ ...account, newUser: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="currentPassword">סיסמה נוכחית <span className="req">*</span></label>
            <input id="currentPassword" type="password" dir="ltr" required autoComplete="current-password" value={account.currentPassword}
              onChange={(e) => setAccount({ ...account, currentPassword: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="newPassword">סיסמה חדשה <span className="opt">(השאירו ריק כדי לא לשנות)</span></label>
            <input id="newPassword" type="password" dir="ltr" minLength={10} autoComplete="new-password" value={account.newPassword}
              onChange={(e) => setAccount({ ...account, newPassword: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="confirm">אימות סיסמה חדשה</label>
            <input id="confirm" type="password" dir="ltr" autoComplete="new-password" value={account.confirm}
              onChange={(e) => setAccount({ ...account, confirm: e.target.value })} />
          </div>
          <div>
            <button className="btn" type="submit">עדכון פרטי התחברות</button>
            <p className="hint">סיסמה של 10 תווים לפחות. העדכון מנתק חיבורים אחרים.</p>
          </div>
        </form>
      </section>

      {toast && <div className={`toast ${toast.kind}`} role="status">{toast.msg}</div>}
    </div>
  );
}
