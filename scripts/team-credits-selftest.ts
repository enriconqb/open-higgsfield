/**
 * Runs the team credit hold and settle against a real MySQL.
 *
 *   TEAM_CREDITS_TEST_DATABASE_URL=mysql://… pnpm exec tsx scripts/team-credits-selftest.ts
 *
 * The database must be local and its name must contain "test". Every row is
 * written under a throwaway team and user, and removed at the end.
 */
import { randomUUID } from "node:crypto";

import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";

const url = process.env.TEAM_CREDITS_TEST_DATABASE_URL?.trim();
if (!url) throw new Error("Set TEAM_CREDITS_TEST_DATABASE_URL to a local test database.");
const target = new URL(url);
if (!["127.0.0.1", "localhost"].includes(target.hostname) || !target.pathname.includes("test")) {
  throw new Error("Refusing: the database must be local and have \"test\" in its name.");
}
process.env.DATABASE_URL = url;

let failures = 0;
function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` | got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`}`);
}

async function main(): Promise<void> {
  const { closePool, execute, queryOne, queryRows } = await import("@/db/client");
  const { holdCredits, settleHold } = await import("@/teams/credits");
  const { bindTeamHold, releaseTeamHold } = await import("@/teams/spend");
  const { recordUsage, settleUsage, usageStatusFromPlatform } = await import("@/usage/record");

  const suffix = randomUUID().slice(0, 8);
  const user: ResultSetHeader = await execute(
    `INSERT INTO users (username, password_hash, password_salt, role, status) VALUES (?, 'x', 'x', 'user', 'active')`,
    [`credits_${suffix}`],
  );
  const userId = user.insertId;
  const team = await execute(`INSERT INTO teams (name, created_by, api_user_id) VALUES (?, ?, ?)`, [
    `credits_${suffix}`,
    userId,
    userId,
  ]);
  const teamId = team.insertId;
  await execute(`INSERT INTO team_members (team_id, user_id) VALUES (?, ?)`, [teamId, userId]);

  let adminId = 0;

  async function fund(usd: number): Promise<void> {
    await execute(`DELETE FROM team_credit_ledger WHERE team_id = ?`, [teamId]);
    await execute(
      `INSERT INTO team_owner_balances (team_id, user_id, funded_usd, remaining_usd, held_usd) VALUES (?, ?, ?, ?, 0)
       ON DUPLICATE KEY UPDATE funded_usd = VALUES(funded_usd), remaining_usd = VALUES(remaining_usd), held_usd = 0`,
      [teamId, userId, usd, usd],
    );
  }
  async function wallet(): Promise<[number, number]> {
    const row = await queryOne<RowDataPacket & { remaining_usd: string; held_usd: string }>(
      `SELECT remaining_usd, held_usd FROM team_owner_balances WHERE team_id = ? AND user_id = ?`,
      [teamId, userId],
    );
    return [Number(row?.remaining_usd), Number(row?.held_usd)];
  }
  async function closing(requestId: string): Promise<string[]> {
    const rows = await queryRows<RowDataPacket & { kind: string }>(
      `SELECT kind FROM team_credit_ledger WHERE team_id = ? AND request_id = ? AND kind IN ('spend', 'release')`,
      [teamId, requestId],
    );
    return rows.map((row) => row.kind);
  }
  const hold = (requestId: string, usd: number) => holdCredits({ teamId, userId, requestId, usd, mode: "global" });
  const settle = (requestId: string, usd: number, ok = true) => settleHold({ teamId, userId, requestId, usd, ok });

  try {
    await fund(10);
    await hold("a", 1);
    await settle("a", 2);
    check("a settled job is charged its actual cost and frees its hold", await wallet(), [8, 0]);

    await fund(10);
    await hold("b", 1);
    await settle("b", 0, false);
    check("a failed job frees its hold without a charge", await wallet(), [10, 0]);

    let charged = 0;
    for (let round = 0; round < 25; round += 1) {
      await fund(10);
      await hold("race", 1);
      await Promise.all(Array.from({ length: 6 }, () => settle("race", 1)));
      charged = Math.max(charged, (await closing("race")).length);
    }
    check("browser poll and settlement worker together charge a job once", charged, 1);
    check("the wallet lost one charge after the race", await wallet(), [9, 0]);

    await fund(2);
    await hold("c", 1);
    await hold("d", 1);
    await settle("c", 2);
    check("a job over its estimate leaves the other job's hold covered", await wallet(), [1, 1]);
    await settle("d", 1);
    check("the other job then spends its own hold", await wallet(), [0, 0]);

    await fund(10);
    await hold("e", 1);
    await settle("no-hold", 3);
    check("a charge without a hold leaves other holds alone", await wallet(), [7, 1]);

    await fund(10);
    await hold("f", 1);
    await settle("no-hold-failed", 3, false);
    check("a failed job without a hold changes nothing", await wallet(), [10, 1]);
    check("and writes no release row", await closing("no-hold-failed"), []);

    const submit = (reserved: string, requestId: string) =>
      recordUsage({
        userId,
        requestId,
        modelId: "test",
        kind: "video",
        spec: "",
        costUsd: null,
        status: "pending",
        teamHold: { teamId, requestId: reserved },
      });

    await fund(10);
    await hold("reserve:1", 1);
    await hold("reserve:2", 1);
    await submit("reserve:1", `${suffix}-1`);
    await submit("reserve:2", `${suffix}-2`);
    await settleUsage({ userId, requestId: `${suffix}-2`, status: "failed" });
    check("two submits from one user keep their own holds", await wallet(), [10, 1]);
    await settleUsage({ userId, requestId: `${suffix}-1`, status: "success", costUsd: 3 });
    check("the worker settles on the job's team without a browser session", await wallet(), [7, 0]);

    await fund(10);
    await hold("reserve:3", 1);
    await releaseTeamHold(userId, { teamId, requestId: "reserve:3" });
    check("a submit the platform refused gives its hold back", await wallet(), [10, 0]);

    await hold("reserve:4", 1);
    await bindTeamHold({ teamId, requestId: "reserve:4" }, `${suffix}-4`);
    await releaseTeamHold(userId, { teamId, requestId: "reserve:4" });
    check("a hold already bound to a platform request is not freed early", await wallet(), [10, 1]);

    await fund(10);
    await recordUsage({
      userId,
      requestId: `${suffix}-own`,
      modelId: "test",
      kind: "video",
      spec: "",
      costUsd: null,
      status: "pending",
      teamId,
    });
    await settleUsage({ userId, requestId: `${suffix}-own`, status: "success", costUsd: 3 });
    check("a job on a personal key never charges the team, even after the key is removed", await wallet(), [10, 0]);
    check("a flagged result ends the job, so its hold is freed", usageStatusFromPlatform("nsfw"), "failed");

    await fund(10);
    await hold("reserve:5", 1);
    await submit("reserve:5", `${suffix}-5`);
    const admin = await execute(
      `INSERT INTO users (username, password_hash, password_salt, role, status) VALUES (?, 'x', 'x', 'user', 'active')`,
      [`credits_admin_${suffix}`],
    );
    adminId = admin.insertId;
    await execute(`INSERT INTO team_members (team_id, user_id) VALUES (?, ?)`, [teamId, adminId]);
    await execute(`INSERT INTO team_owner_balances (team_id, user_id, funded_usd, remaining_usd, held_usd) VALUES (?, ?, 10, 10, 1)`, [teamId, adminId]);
    await execute(`UPDATE team_credit_ledger SET note = ? WHERE team_id = ? AND request_id = ?`, [`owner:${adminId}`, teamId, `${suffix}-5`]);
    await execute(`DELETE FROM team_members WHERE team_id = ? AND user_id = ?`, [teamId, userId]);
    await settleUsage({ userId, requestId: `${suffix}-5`, status: "success", costUsd: 2 });
    const owner = await queryOne<RowDataPacket & { remaining_usd: string; held_usd: string }>(
      `SELECT remaining_usd, held_usd FROM team_owner_balances WHERE team_id = ? AND user_id = ?`,
      [teamId, adminId],
    );
    check("a job still settles after its member left the team", [Number(owner?.remaining_usd), Number(owner?.held_usd)], [8, 0]);
  } finally {
    await execute(`DELETE FROM usage_events WHERE user_id = ?`, [userId]);
    await execute(`DELETE FROM teams WHERE id = ?`, [teamId]);
    await execute(`DELETE FROM users WHERE id IN (?, ?)`, [userId, adminId]);
    await closePool();
  }
  console.log(failures === 0 ? "All team credit checks passed." : `${failures} check(s) failed.`);
  process.exitCode = failures === 0 ? 0 : 1;
}

void main();
