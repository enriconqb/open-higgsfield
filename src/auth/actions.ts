"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { withBasePath } from "@/base-path";
import { modelsFor } from "@/generation/catalog";
import { actionFailure, run, type ActionResult } from "@/lib/action-result";

import {
  createApiToken,
  listApiTokens,
  normalizeScopes,
  revokeAllApiTokens,
  deleteApiToken,
  revokeApiToken,
  type PublicApiToken,
} from "./api-tokens";
import { decryptApiKey, encryptApiKey } from "./crypto-key";
import { requireActiveUser, requireSuperadmin } from "./guard";
import { sealSecret } from "./sealed-key";
import {
  createPasswordSalt,
  deriveWrappingKey,
  hashPassword,
  requirePassword,
  requireUsername,
  verifyPassword,
} from "./password";
import { clearSession, readSession, writeSession } from "./session";
import type { PublicUser, SessionUser, UserStatus } from "./types";
import {
  changeOwnPassword,
  createUser,
  deleteApiKey,
  deleteUser,
  findUserById,
  findUserByUsername,
  getApiKeyRow,
  listUsers,
  toPublic,
  updateUserStatus,
  upsertApiKey,
} from "./users";

export type AuthState = {
  user: PublicUser | null;
  hasApiKey: boolean;
  activeTeamId: number | null;
  teams: { id: number; name: string; role: "team_admin" | "member" }[];
  pendingInvites: number;
  creditAlerts: number;
  teamBalance: number | null;
};

export async function getAuthState(): Promise<ActionResult<AuthState>> {
  return run(getAuthStateHandler);
}

async function getAuthStateHandler(): Promise<AuthState> {
  const session = await readSession();
  if (!session) {
    return { user: null, hasApiKey: false, activeTeamId: null, teams: [], pendingInvites: 0, creditAlerts: 0, teamBalance: null };
  }
  const key = await getApiKeyRow(session.id);
  const empty = {
    user: {
      id: session.id,
      username: session.username,
      role: session.role,
      status: session.status,
    },
    hasApiKey: key !== null,
    activeTeamId: null as number | null,
    teams: [] as { id: number; name: string; role: "team_admin" | "member" }[],
    pendingInvites: 0,
    creditAlerts: 0,
    teamBalance: null,
  };
  try {
    const { listTeamsForUser, pendingInvitesFor, countUnreadCreditAlerts } = await import("@/teams/store");
    const { workspaceFor } = await import("@/teams/access");
    const teams = await listTeamsForUser(session.id);
    const workspace = await workspaceFor(session);
    const invites = await pendingInvitesFor(session.username);
    const creditAlerts =
      workspace.teamId && workspace.role === "team_admin" ? await countUnreadCreditAlerts(workspace.teamId) : 0;
    let teamBalance: number | null = null;
    if (workspace.teamId) {
      const { snapshotFor } = await import("@/teams/credits");
      const snap = await snapshotFor(workspace.teamId, session.id, true);
      teamBalance = snap.remaining;
    }
    return {
      ...empty,
      activeTeamId: workspace.teamId,
      teams: teams.map((team) => ({ id: team.id, name: team.name, role: team.role })),
      pendingInvites: invites.length,
      creditAlerts,
      teamBalance,
    };
  } catch (caught) {
    console.error("[auth] team state unavailable", caught instanceof Error ? caught.message : caught);
    return empty;
  }
}

export async function registerAccount(data: unknown): Promise<ActionResult<{ message: string }>> {
  return run(() => registerAccountHandler(data));
}

async function registerAccountHandler(data: unknown): Promise<{ message: string }> {
  const body = asObject(data);
  const username = requireUsername(body.username);
  const password = requirePassword(body.password);

  /* One answer for both outcomes. Reporting "username is already taken" turned
     /register into an account-name oracle for anonymous callers (pentest finding
     vuln-0002, 2 Nov 2026). A registration whose name is taken simply gets the same
     pending-approval notice — and is never approved, because no row is written.

     The hash is computed before the lookup and on both paths, so a taken name does
     not answer measurably faster than a free one either. */
  const passwordHash = await hashPassword(password);
  const passwordSalt = createPasswordSalt();
  const existing = await findUserByUsername(username);
  if (!existing) {
    await createUser({
      username,
      passwordHash,
      passwordSalt,
      role: "user",
      status: "pending",
    });
  }

  return {
    message: "Registration received. Wait for a superadmin to approve your account before logging in.",
  };
}

export async function loginAccount(data: unknown): Promise<ActionResult<AuthState>> {
  const result = await run(() => loginAccountHandler(data));
  if (!result.ok) return result;
  try {
    await writeSession(result.data.session);
  } catch (caught) {
    return actionFailure(caught);
  }
  /* Cookie writes mark this static route for a re-render. Redirect instead of
     returning, so Next navigates to the studio and does not re-render /login
     inside the action response (that re-render is React #441 in production). */
  redirect("/");
}

async function loginAccountHandler(data: unknown): Promise<AuthState & { session: SessionUser }> {
  const body = asObject(data);
  const username = requireUsername(body.username);
  const password = requirePassword(body.password);

  const user = await findUserByUsername(username);
  if (!user || !(await verifyPassword(password, user.password_hash))) {
    throw new Error("Invalid username or password");
  }
  if (user.status === "pending") {
    throw new Error("Account is waiting for superadmin approval");
  }
  if (user.status === "disabled") {
    throw new Error("Account is disabled");
  }

  const wrappingKey = await deriveWrappingKey(password, user.password_salt);
  const publicUser = toPublic(user);
  const { rememberedWorkspace } = await import("@/teams/store");
  const activeTeamId = await rememberedWorkspace(publicUser.id);
  const session: SessionUser = {
    ...publicUser,
    wrappingKey: wrappingKey.toString("base64"),
    activeTeamId,
  };
  const key = await getApiKeyRow(publicUser.id);
  return {
    user: publicUser,
    hasApiKey: key !== null,
    activeTeamId,
    teams: [],
    pendingInvites: 0,
    creditAlerts: 0,
    teamBalance: null,
    session,
  };
}

export async function logoutAccount(): Promise<ActionResult<void>> {
  await clearSession();
  return { ok: true, data: undefined };
}

export async function adminListUsers(): Promise<ActionResult<PublicUser[]>> {
  return run(listUsersHandler);
}

async function listUsersHandler(): Promise<PublicUser[]> {
  await requireSuperadmin();
  return listUsers();
}

export async function adminSetUserStatus(data: unknown): Promise<ActionResult<PublicUser[]>> {
  return run(() => adminSetUserStatusHandler(data));
}

async function adminSetUserStatusHandler(data: unknown): Promise<PublicUser[]> {
  const admin = await requireSuperadmin();
  const body = asObject(data);
  const id = Number(body.id);
  const status = body.status;
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid user");
  if (status !== "pending" && status !== "active" && status !== "disabled") {
    throw new Error("Invalid status");
  }
  if (id === admin.id) throw new Error("Cannot change your own status");

  const target = await findUserById(id);
  if (!target) throw new Error("User not found");
  if (target.role === "superadmin" || target.role === "admin") {
    throw new Error("Cannot change this account's status");
  }

  const ok = await updateUserStatus(id, status as UserStatus);
  if (!ok) throw new Error("Could not update user");
  return listUsers();
}

export async function adminCreateUser(data: unknown): Promise<ActionResult<PublicUser[]>> {
  return run(() => adminCreateUserHandler(data));
}

async function adminCreateUserHandler(data: unknown): Promise<PublicUser[]> {
  await requireSuperadmin();
  const body = asObject(data);
  const username = requireUsername(body.username);
  const password = requirePassword(body.password);
  const role =
    body.role === undefined || body.role === "user"
      ? "user"
      : body.role === "admin"
        ? "admin"
        : body.role === "superadmin"
          ? "superadmin"
          : null;
  if (!role) throw new Error("Invalid role");
  const existing = await findUserByUsername(username);
  if (existing) throw new Error("Username is already taken");
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (apiKey && /\s/.test(apiKey)) throw new Error("Enter an API key");
  const passwordSalt = createPasswordSalt();
  const id = await createUser({
    username,
    passwordHash: await hashPassword(password),
    passwordSalt,
    role,
    status: "active",
  });
  if (apiKey) {
    const provider =
      body.provider === "higgsfield" ? "higgsfield" : body.provider === "openrouter" || body.provider === undefined ? "openrouter" : null;
    if (!provider) throw new Error("Invalid API provider");
    const wrappingKey = await deriveWrappingKey(password, passwordSalt);
    const encrypted = encryptApiKey(apiKey, provider, wrappingKey);
    await upsertApiKey(id, {
      provider: encrypted.provider,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
    });
  }
  return listUsers();
}

export async function adminClearUserApiKey(data: unknown): Promise<ActionResult<PublicUser[]>> {
  return run(() => adminClearUserApiKeyHandler(data));
}

async function adminClearUserApiKeyHandler(data: unknown): Promise<PublicUser[]> {
  const admin = await requireSuperadmin();
  const body = asObject(data);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid user");
  if (id === admin.id) throw new Error("Cannot remove your own API key here");
  const target = await findUserById(id);
  if (!target) throw new Error("User not found");
  const key = await getApiKeyRow(id);
  if (!key) throw new Error("This user has no API key");
  await deleteApiKey(id);
  return listUsers();
}

export async function adminDeleteUser(data: unknown): Promise<ActionResult<PublicUser[]>> {
  return run(() => adminDeleteUserHandler(data));
}

async function adminDeleteUserHandler(data: unknown): Promise<PublicUser[]> {
  const admin = await requireSuperadmin();
  const body = asObject(data);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid user");
  if (id === admin.id) throw new Error("Cannot delete your own account");
  const target = await findUserById(id);
  if (!target) throw new Error("User not found");
  if (target.role === "superadmin") throw new Error("Cannot delete a superadmin");
  if (target.role === "admin" && admin.role !== "superadmin") {
    throw new Error("Only a superadmin can delete an admin");
  }
  const ok = await deleteUser(id);
  if (!ok) throw new Error("Could not delete user");
  const { disconnectFlow } = await import("@/flow/connection");
  await disconnectFlow(id, true);
  return listUsers();
}

export async function saveEncryptedPlatformKey(data: unknown): Promise<ActionResult<AuthState>> {
  return run(() => saveEncryptedPlatformKeyHandler(data));
}

async function saveEncryptedPlatformKeyHandler(data: unknown): Promise<AuthState> {
  const session = await requireActiveUser();
  const body = asObject(data);
  const apiKey = body.apiKey ?? body.api_key;
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error("Enter an API key");
  if (/\s/.test(apiKey.trim())) throw new Error("Enter an API key");
  const provider = body.provider === "higgsfield" ? "higgsfield" : "openrouter";

  const wrappingKey = Buffer.from(session.wrappingKey, "base64");
  const encrypted = encryptApiKey(apiKey.trim(), provider, wrappingKey);
  await upsertApiKey(session.id, {
    provider: encrypted.provider,
    ciphertext: encrypted.ciphertext,
    iv: encrypted.iv,
    authTag: encrypted.authTag,
  });

  return {
    user: {
      id: session.id,
      username: session.username,
      role: session.role,
      status: session.status,
    },
    hasApiKey: true,
    activeTeamId: session.activeTeamId ?? null,
    teams: [],
    pendingInvites: 0,
    creditAlerts: 0,
    teamBalance: null,
  };
}

export async function changePassword(data: unknown): Promise<ActionResult<{ message: string }>> {
  const result = await run(() => changePasswordHandler(data));
  if (!result.ok) return result;
  await writeSession(result.data.session);
  return { ok: true, data: { message: result.data.message } };
}

async function changePasswordHandler(data: unknown): Promise<{ message: string; session: SessionUser }> {
  const session = await requireActiveUser();
  const body = asObject(data);
  const currentPassword = requirePassword(body.currentPassword);
  const nextPassword = requirePassword(body.nextPassword);
  if (currentPassword === nextPassword) {
    throw new Error("New password must be different");
  }

  const user = await findUserById(session.id);
  if (!user || user.status !== "active") throw new Error("Account is not active");
  if (!(await verifyPassword(currentPassword, user.password_hash))) {
    throw new Error("Current password is incorrect");
  }

  const oldWrap = await deriveWrappingKey(currentPassword, user.password_salt);
  const passwordSalt = createPasswordSalt();
  const passwordHash = await hashPassword(nextPassword);
  const newWrap = await deriveWrappingKey(nextPassword, passwordSalt);

  const row = await getApiKeyRow(session.id);
  let rewrapped: {
    provider: string;
    ciphertext: Buffer;
    iv: Buffer;
    authTag: Buffer;
  } | null = null;
  if (row) {
    let plain: ReturnType<typeof decryptApiKey>;
    try {
      plain = decryptApiKey(row, oldWrap);
    } catch {
      throw new Error("Could not unlock the saved API key. Re-save the key, then change the password.");
    }
    const encrypted = encryptApiKey(plain.apiKey, plain.provider, newWrap);
    rewrapped = {
      provider: encrypted.provider,
      ciphertext: encrypted.ciphertext,
      iv: encrypted.iv,
      authTag: encrypted.authTag,
    };
  }

  await changeOwnPassword({
    userId: session.id,
    passwordHash,
    passwordSalt,
    rewrapped,
  });

  /** Every token holds a copy of the old wrapping key, which the new password
      just made useless. Revoking is honest: the client sees 401, not a mystery. */
  const revoked = await revokeAllApiTokens(session.id);

  return {
    message: revoked
      ? `Password updated. ${revoked} API token(s) revoked — create a new one for OpenMontage.`
      : "Password updated.",
    session: {
      id: session.id,
      username: session.username,
      role: session.role,
      status: session.status,
      wrappingKey: newWrap.toString("base64"),
    },
  };
}

export type CreatedApiToken = {
  token: string;
  record: PublicApiToken;
  tokens: PublicApiToken[];
};

export type PublicApiInfo = {
  /** Absolute API root, e.g. http://192.168.1.100/video-gen/api/v1 */
  apiBase: string;
  appBase: string;
  playbackBase: string;
  models: { image: string; video: string } | null;
};

/** Safe without a session: the door and the menu, never a key. The base URL is
    derived from the host that is already in the visitor's address bar. */
export async function getPublicApiInfo(): Promise<ActionResult<PublicApiInfo>> {
  return run(getPublicApiInfoHandler);
}

async function getPublicApiInfoHandler(): Promise<PublicApiInfo> {
  const appBase = await requestBase();
  return {
    apiBase: `${appBase}${withBasePath("/api/v1")}`,
    appBase: appBase || withBasePath("/"),
    playbackBase: appBase || "",
    models: publicModelHints(),
  };
}

async function requestBase(): Promise<string> {
  const incoming = await headers();
  const host = incoming.get("x-forwarded-host") ?? incoming.get("host");
  if (!host) return "";
  const proto = incoming.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}

/** First model of each surface, so the page can show a real example without a token. */
function publicModelHints(): { image: string; video: string } | null {
  try {
    const entries = modelsFor("openrouter");
    const pick = (surface: "image" | "video") => {
      const studio = entries.find((entry) => entry.surface === surface && !entry.id.startsWith("or-"));
      return (studio ?? entries.find((entry) => entry.surface === surface))?.id ?? "";
    };
    const image = pick("image");
    const video = pick("video");
    return image && video ? { image, video } : null;
  } catch {
    return null;
  }
}

export async function listApiTokensAction(): Promise<ActionResult<PublicApiToken[]>> {
  return run(listApiTokensHandler);
}

async function listApiTokensHandler(): Promise<PublicApiToken[]> {
  const session = await requireActiveUser();
  return listApiTokens(session.id);
}

/** Returns the plaintext once; only its SHA-256 hash is stored afterwards. */
export async function createApiTokenAction(data: unknown): Promise<ActionResult<CreatedApiToken>> {
  return run(() => createApiTokenActionHandler(data));
}

async function createApiTokenActionHandler(data: unknown): Promise<CreatedApiToken> {
  const session = await requireActiveUser();
  const body = asObject(data);
  const label = typeof body.label === "string" ? body.label.trim().slice(0, 64) : "";
  const days = Number(body.expiresInDays ?? 0);
  const expiresAt =
    Number.isFinite(days) && days > 0 ? new Date(Date.now() + Math.min(days, 3650) * 86_400_000) : null;
  const wrappingKey = Buffer.from(session.wrappingKey, "base64");
  if (wrappingKey.length !== 32) throw new Error("Session key is unusable. Log in again.");

  const { workspaceFor } = await import("@/teams/access");
  const workspace = await workspaceFor(session);
  const created = await createApiToken({
    userId: session.id,
    teamId: workspace.teamId,
    label: label || "Claude",
    scopes: normalizeScopes(body.scopes),
    expiresAt,
    sealedWrappingKey: sealSecret(session.wrappingKey),
  });

  return { token: created.token, record: created.record, tokens: await listApiTokens(session.id) };
}

export async function revokeApiTokenAction(data: unknown): Promise<ActionResult<PublicApiToken[]>> {
  return run(() => revokeApiTokenActionHandler(data));
}

async function revokeApiTokenActionHandler(data: unknown): Promise<PublicApiToken[]> {
  const session = await requireActiveUser();
  const body = asObject(data);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid token");
  await revokeApiToken(session.id, id);
  return listApiTokens(session.id);
}

export async function deleteApiTokenAction(data: unknown): Promise<ActionResult<PublicApiToken[]>> {
  return run(() => deleteApiTokenActionHandler(data));
}

async function deleteApiTokenActionHandler(data: unknown): Promise<PublicApiToken[]> {
  const session = await requireActiveUser();
  const body = asObject(data);
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid token");
  const removed = await deleteApiToken(session.id, id);
  if (!removed) throw new Error("Revoke the token before deleting it");
  return listApiTokens(session.id);
}

export async function clearEncryptedPlatformKey(): Promise<ActionResult<AuthState>> {
  return run(clearEncryptedPlatformKeyHandler);
}

async function clearEncryptedPlatformKeyHandler(): Promise<AuthState> {
  const session = await requireActiveUser();
  await deleteApiKey(session.id);
  return {
    user: {
      id: session.id,
      username: session.username,
      role: session.role,
      status: session.status,
    },
    hasApiKey: false,
    activeTeamId: session.activeTeamId ?? null,
    teams: [],
    pendingInvites: 0,
    creditAlerts: 0,
    teamBalance: null,
  };
}

function asObject(data: unknown): Record<string, unknown> {
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Invalid request");
  }
  return data as Record<string, unknown>;
}
