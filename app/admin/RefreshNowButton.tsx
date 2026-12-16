"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

/** Re-checks one NOWPayments payment with the NOWPayments API, then reloads the list. */
export default function RefreshNowButton({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function run() {
    setBusy(true);
    setMsg("");
    try {
      const res = await fetch("/api/admin/nowpayments-refresh", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "הבדיקה נכשלה");
      router.refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="refresh">
      <button type="button" className="link-btn" disabled={busy} onClick={run}>{busy ? "בודק..." : "↻ בדיקת סטטוס"}</button>
      {msg && <div className="pay-err">{msg}</div>}
    </div>
  );
}
