export const title = "Team credit hold and settle";

function openHoldSum(ledger) {
  const rows = Array.isArray(ledger) ? ledger : Object.values(ledger ?? {});
  const spent = new Set();
  for (const row of rows) {
    if (row.kind === "spend" || row.kind === "release") spent.add(JSON.stringify(row.req));
  }
  let sum = 0;
  for (const row of rows) {
    if (row.kind === "hold" && !spent.has(JSON.stringify(row.req))) sum += row.amt;
  }
  return sum;
}

export const state = (v) => ({
  Wallet:
    v.remaining < v.held
      ? "Held exceeds remaining"
      : v.held !== openHoldSum(v.ledger)
        ? "Held disagrees with open holds"
        : v.held > 0
          ? "Balance held"
          : "Balance free",
  Pending: v.pending === "none" ? "No pending hold" : "Pending hold stashed",
});

export const group = (v) => (v.remaining < v.held ? "broken" : "ok");

export const colors = { ok: "teal", broken: "orange" };

export function step(action, from, to) {
  if (action.startsWith("ReserveHold")) return "holdCredits menambah held_usd";
  if (action.startsWith("ReserveRefuse")) return "holdCredits menolak karena saldo kurang";
  if (action.startsWith("StashPending")) return "reserveTeamSpend menaruh hold di Map user";
  if (action.startsWith("Submit")) return "platform menerima generate";
  if (action.startsWith("BindTake")) return "bindHoldToRequest mengambil hold dari Map";
  if (action.startsWith("BindMiss")) return "bindHoldToRequest tidak menemukan hold job ini";
  if (action.startsWith("BindWrite")) return "ledger hold diganti ke request id platform";
  if (action.startsWith("SettleBegin")) return "browser atau worker mulai settleHold";
  if (action.startsWith("SettleCheck")) return "settleHold membaca hold dan cek spend/release";
  if (action.startsWith("SettleSkip")) return "settleHold berhenti karena sudah selesai";
  if (action.startsWith("SettleLock")) return "settleHold mengunci dompet";
  if (action.startsWith("SettleApply")) return "settleHold menulis spend atau release";
  if (action.startsWith("Done")) return null;
  return action;
}
