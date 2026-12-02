import type { PoolConnection, RowDataPacket } from "mysql2/promise";

import { requireActiveUser } from "@/auth/guard";
import { hasStudioAdminAccess } from "@/auth/types";
import { getPool, queryOne, queryRows } from "@/db/client";
import { isRunRecord, retainPlayedMedia, pageRuns, type GalleryCursor, type RunRecord } from "@/openhiggsfield/history";

import { archiveRunRecord } from "./archive-media";
import { listActiveJobIds } from "./api-jobs";
import { purgeGalleryTrashFor, TRASH_DAYS } from "./gallery-trash";
import { kickSettle } from "./settle";

type ResultRow = RowDataPacket & {
  client_id?: string;
  payload: unknown;
};

export type GalleryPage = { records: RunRecord[]; nextCursor: GalleryCursor | null };

export async function listGenerationResults(cursor: GalleryCursor | null = null): Promise<GalleryPage> {
  const user = await requireActiveUser();
  /* Opening the studio is a good moment to finish whatever the server is still
     following, so a run that completed while nobody watched is already here
     instead of waiting for the next worker tick. */
  kickSettle(user.id);
  const { workspaceFor } = await import("@/teams/access");
  const workspace = await workspaceFor(user);
  const records = workspace.teamId
    ? await listGenerationResultsForTeam(workspace.teamId)
    : await listGenerationResultsFor(user.id);
  return pageRuns(records, cursor);
}

async function listGenerationResultsForTeam(teamId: number): Promise<RunRecord[]> {
  const rows = await queryRows<ResultRow & { username?: string }>(
    `SELECT g.payload, u.username
     FROM generation_results g
     LEFT JOIN users u ON u.id = g.created_by
     WHERE g.team_id = ?`,
    [teamId],
  );
  const records = rows.map((row) => stampCreator(parsePayload(row.payload), row.username)).filter(isRunRecord);
  records.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return records;
}

/** Unauthenticated twin, for scripts and tests that already know the owner. */
export async function listGenerationResultsFor(userId: number): Promise<RunRecord[]> {
  const rows = await queryRows<ResultRow>(
    `SELECT payload FROM generation_results WHERE user_id = ? AND team_id IS NULL`,
    [userId],
  );
  const records = rows.map((row) => parsePayload(row.payload)).filter(isRunRecord);
  records.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return records;
}

/** Replaces this account's gallery rows with the given list, including removals.
    The studio only calls this after it has loaded the server list, so an API row
    (`#api`) missing from that list was deleted by the user and moves to Temp.
    API rows still in the list are upserted, not wiped and rewritten in bulk. */
export async function replaceGenerationResults(
  records: RunRecord[],
  removedIds?: string[],
): Promise<RunRecord[]> {
  const user = await requireActiveUser();
  const { workspaceFor } = await import("@/teams/access");
  const workspace = await workspaceFor(user);
  return replaceGenerationResultsFor(user.id, records, workspace.teamId, removedIds);
}

/** Unauthenticated twin, for scripts and tests that already know the owner. */
export async function replaceGenerationResultsFor(
  userId: number,
  records: RunRecord[],
  teamId: number | null = null,
  removedIds?: string[],
): Promise<RunRecord[]> {
  const incoming = records.filter(isRunRecord);
  const next = await Promise.all(
    incoming.map(async (record) => {
      const archived = await archiveRunRecord(userId, record);
      if (teamId && !archived.createdBy) {
        const owner = await queryOne<{ username: string } & import("mysql2/promise").RowDataPacket>(
          `SELECT username FROM users WHERE id = ?`,
          [userId],
        );
        return { ...archived, createdBy: owner?.username };
      }
      return archived;
    }),
  );
  const publish = await teamPublishable(next, userId, teamId);
  const kept = new Set(publish.map((record) => record.id.slice(0, 191)));
  const scope = teamId == null ? `user_id = ? AND team_id IS NULL` : `user_id = ? AND team_id = ?`;
  const scopeParams = teamId == null ? [userId] : [userId, teamId];
  /* A row the server is still following but this browser has not seen yet is
     not a deletion: it belongs to a job in flight, and the settlement worker
     writes its finished copy under the same id. Dropping it here would move a
     running generation to Temp behind the visitor's back. */
  const moving = teamId == null ? await listActiveJobIds(userId).catch(() => new Set<string>()) : new Set<string>();
  const connection = await getPool().getConnection();
  let writing = publish;
  try {
    await connection.beginTransaction();
    /* A team save only refreshes rows the browser still has. Missing rows are
       not deletions; Temp changes only when a chosen item is deleted or restored. */
    if (teamId == null) {
      const [existing] = await connection.query<ResultRow[]>(
        `SELECT client_id, payload FROM generation_results WHERE ${scope}`,
        scopeParams,
      );
      /* A partial studio save names the deletions. Anything it has not loaded
         yet stays in the gallery. A full replace (no removed list) still treats
         absence as a deletion, which the tests use to clear an account. */
      const named = removedIds?.map((id) => id.slice(0, 191)).filter(Boolean);
      const dropped: string[] = [];
      for (const row of existing) {
        if (!row.client_id || kept.has(row.client_id) || moving.has(row.client_id)) continue;
        if (named && !named.includes(row.client_id)) continue;
        dropped.push(row.client_id);
        await connection.query(
          `INSERT INTO gallery_trash (user_id, team_id, created_by, client_id, payload, deleted_at, expires_at)
           VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${TRASH_DAYS} DAY))
           ON DUPLICATE KEY UPDATE payload = VALUES(payload)`,
          [userId, teamId, userId, row.client_id, JSON.stringify(parsePayload(row.payload) ?? row.payload)],
        );
      }
      if (dropped.length > 0) {
        const marks = dropped.map(() => "?").join(", ");
        await connection.query(
          `DELETE FROM generation_results WHERE ${scope} AND client_id IN (${marks})`,
          [...scopeParams, ...dropped],
        );
      }
      if (kept.size > 0) {
        const marks = [...kept].map(() => "?").join(", ");
        await connection.query(
          `DELETE FROM gallery_trash WHERE ${scope} AND client_id IN (${marks})`,
          [...scopeParams, ...kept],
        );
      }
      if (!named) {
        const protectedMarks = [...moving];
        const keepMoving = protectedMarks.length
          ? ` AND client_id NOT IN (${protectedMarks.map(() => "?").join(", ")})`
          : "";
        await connection.query(
          `DELETE FROM generation_results WHERE ${scope} AND client_id NOT LIKE '%#api'${keepMoving}`,
          [...scopeParams, ...protectedMarks],
        );
      }
    }
    const ready = teamId == null ? publish : await withoutTeamTrash(connection, teamId, publish);
    writing = await withKeptMedia(connection, userId, ready);
    for (const record of writing) {
      await connection.query(
        `INSERT INTO generation_results (user_id, team_id, created_by, client_id, payload) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE payload = IF(
           JSON_LENGTH(JSON_EXTRACT(generation_results.payload, '$.urls')) > 0
           AND (JSON_LENGTH(JSON_EXTRACT(VALUES(payload), '$.urls')) IS NULL OR JSON_LENGTH(JSON_EXTRACT(VALUES(payload), '$.urls')) = 0),
           generation_results.payload,
           VALUES(payload)
         ), team_id = VALUES(team_id), created_by = COALESCE(generation_results.created_by, VALUES(created_by)), updated_at = CURRENT_TIMESTAMP`,
        [userId, teamId, userId, record.id.slice(0, 191), JSON.stringify(record)],
      );
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  await purgeGalleryTrashFor(userId, { reason: "expired" });
  return writing;
}

/** Moves the chosen team assets into Temp, including a run whose gallery row is not stored yet. */
export async function trashTeamResults(records: RunRecord[]): Promise<void> {
  const user = await requireActiveUser();
  const { workspaceFor } = await import("@/teams/access");
  const workspace = await workspaceFor(user);
  if (!workspace.teamId) return;
  const chosen = records.filter(isRunRecord);
  const ids = uniqueIds(chosen.map((record) => record.id));
  if (ids.length === 0) return;
  const marks = ids.map(() => "?").join(", ");
  const byId = new Map(chosen.map((record) => [record.id.slice(0, 191), record]));
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<(ResultRow & { user_id: number; created_by: number | null })[]>(
      `SELECT user_id, created_by, client_id, payload FROM generation_results
       WHERE team_id = ? AND client_id IN (${marks})`,
      [workspace.teamId, ...ids],
    );
    assertOwnRows(user.id, workspace.role, user.role, rows, "delete");
    const found = new Set<string>();
    for (const row of rows) {
      found.add(row.client_id ?? "");
      await connection.query(
        `INSERT INTO gallery_trash (user_id, team_id, created_by, client_id, payload, deleted_at, expires_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${TRASH_DAYS} DAY))
         ON DUPLICATE KEY UPDATE payload = VALUES(payload), team_id = VALUES(team_id), deleted_at = CURRENT_TIMESTAMP,
           expires_at = VALUES(expires_at)`,
        [row.user_id, workspace.teamId, row.created_by, row.client_id, JSON.stringify(parsePayload(row.payload) ?? row.payload)],
      );
    }
    for (const id of ids) {
      if (found.has(id)) continue;
      const record = byId.get(id);
      if (!record) continue;
      await connection.query(
        `INSERT INTO gallery_trash (user_id, team_id, created_by, client_id, payload, deleted_at, expires_at)
         VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${TRASH_DAYS} DAY))
         ON DUPLICATE KEY UPDATE payload = VALUES(payload), team_id = VALUES(team_id), deleted_at = CURRENT_TIMESTAMP,
           expires_at = VALUES(expires_at)`,
        [user.id, workspace.teamId, user.id, id, JSON.stringify(record)],
      );
    }
    await connection.query(
      `DELETE FROM generation_results WHERE team_id = ? AND client_id IN (${marks})`,
      [workspace.teamId, ...ids],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const { notifyTeamGallery } = await import("./gallery-signal");
  notifyTeamGallery(workspace.teamId);
}

/** Puts Temp rows back on the team gallery and removes them from Temp. */
export async function restoreTeamResults(clientIds: string[]): Promise<void> {
  const user = await requireActiveUser();
  const { workspaceFor } = await import("@/teams/access");
  const workspace = await workspaceFor(user);
  if (!workspace.teamId) return;
  const ids = uniqueIds(clientIds);
  if (ids.length === 0) return;
  const marks = ids.map(() => "?").join(", ");
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query<(ResultRow & { user_id: number; created_by: number | null })[]>(
      `SELECT user_id, created_by, client_id, payload FROM gallery_trash
       WHERE team_id = ? AND client_id IN (${marks})`,
      [workspace.teamId, ...ids],
    );
    assertOwnRows(user.id, workspace.role, user.role, rows, "restore");
    for (const row of rows) {
      await connection.query(
        `INSERT INTO generation_results (user_id, team_id, created_by, client_id, payload)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE payload = VALUES(payload), team_id = VALUES(team_id), updated_at = CURRENT_TIMESTAMP`,
        [row.user_id, workspace.teamId, row.created_by, row.client_id, JSON.stringify(parsePayload(row.payload) ?? row.payload)],
      );
    }
    await connection.query(
      `DELETE FROM gallery_trash WHERE team_id = ? AND client_id IN (${marks})`,
      [workspace.teamId, ...ids],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  const { notifyTeamGallery } = await import("./gallery-signal");
  notifyTeamGallery(workspace.teamId);
}

async function withKeptMedia(
  connection: PoolConnection,
  userId: number,
  records: RunRecord[],
): Promise<RunRecord[]> {
  if (records.length === 0) return records;
  const ids = records.map((record) => record.id.slice(0, 191));
  const marks = ids.map(() => "?").join(", ");
  const [rows] = await connection.query<(ResultRow & { client_id: string })[]>(
    `SELECT client_id, payload FROM generation_results WHERE user_id = ? AND client_id IN (${marks})`,
    [userId, ...ids],
  );
  const previous = new Map<string, RunRecord>();
  for (const row of rows) {
    const parsed = parsePayload(row.payload);
    if (row.client_id && isRunRecord(parsed)) previous.set(row.client_id, parsed);
  }
  return records.map((record) => {
    const prior = previous.get(record.id.slice(0, 191));
    return prior ? retainPlayedMedia(prior, record) : record;
  });
}

async function teamPublishable(records: RunRecord[], userId: number, teamId: number | null): Promise<RunRecord[]> {
  if (!teamId || records.length === 0) return records;
  const ids = records.map((record) => record.id.slice(0, 191));
  const marks = ids.map(() => "?").join(", ");
  const trashed = await queryRows<ResultRow & { client_id: string }>(
    `SELECT client_id FROM gallery_trash WHERE team_id = ? AND client_id IN (${marks})`,
    [teamId, ...ids],
  );
  const foreign = await queryRows<ResultRow & { client_id: string }>(
    `SELECT client_id FROM generation_results WHERE team_id = ? AND user_id <> ? AND client_id IN (${marks})`,
    [teamId, userId, ...ids],
  );
  const skip = new Set([...trashed, ...foreign].map((row) => row.client_id));
  return records.filter((record) => !skip.has(record.id.slice(0, 191)));
}

function assertOwnRows(
  userId: number,
  teamRole: "team_admin" | "member" | null,
  platformRole: "superadmin" | "admin" | "user",
  rows: { user_id: number; created_by: number | null }[],
  action: "delete" | "restore",
): void {
  if (teamRole === "team_admin" || hasStudioAdminAccess(platformRole)) return;
  const foreign = rows.some((row) => Number(row.created_by ?? row.user_id) !== userId && Number(row.user_id) !== userId);
  if (foreign) {
    throw new Error(action === "delete" ? "You can only delete runs you created" : "You can only restore runs you created");
  }
}

async function withoutTeamTrash(connection: PoolConnection, teamId: number, records: RunRecord[]): Promise<RunRecord[]> {
  if (records.length === 0) return records;
  const ids = records.map((record) => record.id.slice(0, 191));
  const marks = ids.map(() => "?").join(", ");
  const [rows] = await connection.query<ResultRow[]>(
    `SELECT client_id FROM gallery_trash WHERE team_id = ? AND client_id IN (${marks})`,
    [teamId, ...ids],
  );
  const blocked = new Set(rows.map((row) => row.client_id).filter((id): id is string => Boolean(id)));
  return records.filter((record) => !blocked.has(record.id.slice(0, 191)));
}

function uniqueIds(clientIds: string[]): string[] {
  return [...new Set(clientIds.map((id) => id.slice(0, 191)).filter(Boolean))];
}

function stampCreator(payload: unknown, username: string | undefined): unknown {
  if (!username || !payload || typeof payload !== "object") return payload;
  const record = payload as RunRecord;
  if (record.createdBy) return record;
  return { ...record, createdBy: username };
}

function parsePayload(payload: unknown): unknown {
  if (typeof payload === "string") {
    try {
      return JSON.parse(payload);
    } catch {
      return null;
    }
  }
  return payload;
}
