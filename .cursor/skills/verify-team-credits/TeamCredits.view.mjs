export const title = "Team credit hold and settle";

export const state = (v) => ({
  Wallet: v.remaining < v.held ? "Held exceeds remaining" : v.held > 0 ? "Balance held" : "Balance free",
  Lock: v.lock === "none" ? "Wallet unlocked" : "Wallet locked",
});

export const group = (v) => (v.remaining < v.held ? "broken" : "ok");

export const colors = { ok: "teal", broken: "orange" };

const STEPS = {
  Hold: "holdCredits menahan saldo, atau menolak kalau kurang",
  SubmitOwnKey: "generate memakai kunci pribadi, tanpa hold",
  Bind: "bindTeamHold memindah hold ke request id platform",
  Refund: "releaseTeamHold mengembalikan hold karena submit gagal",
  SettleStart: "browser atau worker mulai settleHold",
  SettleLock: "settleHold mengunci dompet",
  SettleApply: "settleHold mengecek ledger lalu menulis spend atau release",
};

export function step(action) {
  return STEPS[action.match(/^\w+/)?.[0]] ?? action;
}
