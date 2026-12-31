"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getAuthState, logoutAccount } from "@/auth/actions";
import { apiUrl } from "@/base-path";
import { AuthRequiredError } from "@/auth/errors";
import type { PublicUser } from "@/auth/types";
import { hasStudioAdminAccess } from "@/auth/types";
import { unwrap } from "@/lib/action-result";
import { platformKeyKind, submitGeneration } from "@/generation/actions";
import { rehostDataMedia } from "@/generation/upload";
import { MissingCredentialsError } from "@/generation/credentials";
import type { KeyProvider } from "@/generation/credentials";
import { snapSettings } from "@/generation/capabilities";
import {
  attachedItems,
  attachedMentions,
  attachmentModeOf,
  flowCreditsFor,
  getModel,
  hasAttachmentModes,
  inAttachmentMode,
  installFlowModels,
  isFlowModel,
  modelsFor,
  parseSettings,
} from "@/generation/catalog";
import { readMyFlowConnection } from "@/flow/actions";
import { installRoster } from "@/generation/catalog/roster";
import { loadModelRoster } from "@/generation/roster-actions";
import type { GenerationPlane, MediaItem, ModelEntry, Surface } from "@/generation/catalog";
import { assemblePlane } from "@/generation/plane";
import type { GenerationStatus } from "@/generation/platform";
import { POLL_DEADLINE_MS, WatchAbandonedError, stopWatching, watchRequest } from "@/generation/poll";
import { useActive } from "@/generation/stores/active";
import { storesFor } from "@/generation/stores/for-surface";
import { resolvePromptMentions, reuseAttachments, sameMentionList, syncPromptMentions, type PromptMention } from "@/generation/mentions";
import { useSettings } from "@/generation/stores/settings";

import { GRAIN_URI, artFor } from "./artwork";
import { Compare } from "./compare";
import { Composer } from "./composer";
import { fileNameFor, saveFile } from "./download";
import { KeyModal } from "./key-modal";
import { TempPanel } from "./temp-panel";
import {
  CROSS_VIEWS,
  PANEL_VIEWS,
  countSetting,
  durationBadge,
  metaOf,
  ratioToCss,
  type GalleryView,
} from "./data";
import { Gallery } from "./gallery";
import { loadHistory, loadTombstones, mergeHistory, replaceRequest, saveHistory, saveTombstones, historyKeyFor, keptBy, withKept, mergeTeamFavorite, matchesAuthor, applySavedMedia, stepRun, type GalleryCursor, type RunRecord } from "./history";
import { sourcesFor } from "./media-source";
import { loadGenerationResults, restoreTeamGallery, saveGenerationResults, trashTeamGallery } from "@/generation/result-actions";
import { CloseIcon, UndoIcon } from "./icons";
import { SelectionBar, type SaveProgress } from "./selection-bar";
import { Timeline } from "./timeline";
import { Topbar } from "./topbar";
import { UnFace } from "./unface-panel";
import { Viewer } from "./viewer";

/* Long enough to read the bar and reach it; the drain line states the window. */
const UNDO_MS = 6000;

export interface ActiveRun {
  /** Identifies the skeleton this run occupies, so a batch clears one tile at
      a time as its own request settles. */
  id: string;
  surface: Surface;
  modelLabel: string;
  ratio: string;
  startedAt: number;
}

type RunDraft = {
  surface: Surface;
  modelId: string;
  modelLabel: string;
  prompt: string;
  ratio: string;
  meta: string;
  badge?: string;
  settings?: Record<string, unknown>;
  media?: MediaItem[];
  promptRaw?: string;
  mentions?: PromptMention[];
  createdAt: number;
  costUsd?: number;
  createdBy?: string;
};

function hueOf(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360;
  return h;
}

function rowId(requestId: string, offset: number, count: number): string {
  return count > 1 ? `${requestId}#${offset}` : requestId;
}

function draftOf(record: RunRecord): RunDraft {
  return {
    surface: record.surface,
    modelId: record.modelId,
    modelLabel: record.modelLabel,
    prompt: record.prompt,
    ratio: record.ratio,
    meta: record.meta,
    badge: record.badge,
    settings: record.settings,
    media: record.media,
    promptRaw: record.promptRaw,
    mentions: record.mentions,
    createdAt: record.createdAt,
    costUsd: record.costUsd,
    createdBy: record.createdBy,
  };
}

function runningRows(requestId: string, count: number, draft: RunDraft): RunRecord[] {
  return Array.from({ length: count }, (_, offset) => {
    const id = rowId(requestId, offset, count);
    return {
      id,
      requestId,
      surface: draft.surface,
      modelId: draft.modelId,
      modelLabel: draft.modelLabel,
      prompt: draft.prompt,
      ratio: draft.ratio,
      meta: draft.meta,
      badge: draft.badge,
      kind: draft.surface,
      urls: [],
      status: "running",
      art: artFor(draft.surface, hueOf(id), id),
      createdAt: draft.createdAt,
      settings: draft.settings,
      ...(draft.media?.length ? { media: draft.media } : {}),
      ...(draft.promptRaw !== undefined ? { promptRaw: draft.promptRaw } : {}),
      ...(draft.mentions?.length ? { mentions: draft.mentions } : {}),
      costUsd: draft.costUsd,
      ...(draft.createdBy ? { createdBy: draft.createdBy } : {}),
    };
  });
}

function terminalRows(requestId: string, draft: RunDraft, status: GenerationStatus): RunRecord[] {
  const urls =
    status.images?.map((image) => image.url) ??
    (status.video ? [status.video.url] : status.audio ? [status.audio.url] : []);
  const completed = status.status === "completed" && urls.length > 0;
  const base = status.requestId || requestId;
  const failure = completed ? undefined : failureText(status);
  const delivered: Array<string | null> = completed ? urls : [null];
  return delivered.map((url, offset) => {
    const id = rowId(base, offset, delivered.length);
    /* The provider link this row came from, kept beside the archived copy: the
       gallery shows it while it still answers and falls back to the copy after.
       Video carries it as sourceUrl, each image carries its own. */
    const source =
      status.images?.[offset]?.sourceUrl ?? status.video?.sourceUrl ?? status.audio?.sourceUrl;
    const remote = url && source && source !== url && /^https:\/\//i.test(source) ? [source] : undefined;
    return {
      id,
      requestId: base,
      surface: draft.surface,
      modelId: draft.modelId,
      modelLabel: draft.modelLabel,
      prompt: draft.prompt,
      ratio: draft.ratio,
      meta: draft.meta,
      badge: draft.badge,
      kind: draft.surface,
      urls: url ? [url] : [],
      ...(remote ? { remoteUrls: remote } : {}),
      status: completed ? "completed" : "failed",
      error: failure,
      art: artFor(draft.surface, hueOf(id), id),
      createdAt: draft.createdAt,
      settings: draft.settings,
      ...(draft.media?.length ? { media: draft.media } : {}),
      ...(draft.promptRaw !== undefined ? { promptRaw: draft.promptRaw } : {}),
      ...(draft.mentions?.length ? { mentions: draft.mentions } : {}),
      costUsd: status.costUsd ?? draft.costUsd,
      ...(draft.createdBy ? { createdBy: draft.createdBy } : {}),
    };
  });
}

/** Short hosted URLs only. Data and blob URLs are too large or too short-lived to keep. */
function durableMedia(plane: GenerationPlane): MediaItem[] {
  const items: MediaItem[] = [];
  for (const list of Object.values(plane.media)) {
    if (!list) continue;
    for (const item of list) {
      if (!item.url || item.url.startsWith("blob:") || item.url.startsWith("data:")) continue;
      items.push({
        id: item.id,
        url: item.url,
        role: item.role,
        ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      });
    }
  }
  return items;
}

function failureText(status: GenerationStatus): string {
  if (status.status === "nsfw") return "the platform flagged the result as NSFW";
  if (status.status === "canceled") return "the run was canceled";
  if (typeof status.error === "string" && status.error) return status.error;
  return "the platform reported a failure";
}

function describeError(caught: unknown, modelId: string): string {
  const message = caught instanceof Error ? caught.message : String(caught);
  if (caught instanceof AuthRequiredError || message.includes("Login required")) {
    return "Sign in to generate.";
  }
  if (caught instanceof MissingCredentialsError || message.includes("Missing platform key")) {
    return "Add your platform key to generate.";
  }
  if (isFlowModel(modelId)) return `Google Flow: ${message}`;
  return `Generation failed — ${message}. Try again; if it repeats, check the key in the sidebar.`;
}

function savedRoster(): void {
  if (typeof window === "undefined") return;
  const raw = window.sessionStorage.getItem("ohf.model-roster");
  if (!raw) return;
  try {
    installRoster(JSON.parse(raw) as ModelEntry[]);
  } catch {
    window.sessionStorage.removeItem("ohf.model-roster");
  }
}

function findKnownModel(id: string, surface: Surface, roster: readonly ModelEntry[] | null): ModelEntry {
  const fromRoster = roster?.find((entry) => entry.id === id);
  if (fromRoster) return fromRoster;
  try {
    return getModel(id);
  } catch {
    return roster?.find((entry) => entry.surface === surface) ?? modelsFor("higgsfield").find((entry) => entry.surface === surface) ?? modelsFor("higgsfield")[0]!;
  }
}

/** The remembered model of the side in use, or that side's first one. Google Flow
    without models for this surface falls back to the normal list. */
function preferredModel(
  surface: Surface,
  normal: readonly ModelEntry[],
  flowModels: readonly ModelEntry[],
): ModelEntry | undefined {
  const { flow, flowBySurface, modelBySurface } = useActive.getState();
  const flowHere = flow && surface !== "audio" ? flowModels.filter((entry) => entry.surface === surface) : [];
  const onFlow = flowHere.length > 0;
  const list = onFlow ? flowHere : normal.filter((entry) => entry.surface === surface);
  const remembered = (onFlow ? flowBySurface : modelBySurface)[surface];
  return list.find((entry) => entry.id === remembered) ?? list[0];
}

export function OpenHiggsfieldApp({ fontClassName = "" }: { fontClassName?: string }) {
  savedRoster();
  const surface = useActive((state) => state.surface);
  const modelId = useActive((state) => state.model);
  const setModel = useActive((state) => state.setModel);
  const flowWanted = useActive((state) => state.flow);
  const setFlow = useActive((state) => state.setFlow);
  const setAttachmentMode = useActive((state) => state.setAttachmentMode);
  /* Null until the Google Flow account is read, empty when it is not usable. */
  const [flowModels, setFlowModels] = useState<readonly ModelEntry[] | null>(null);
  const [flowCredits, setFlowCredits] = useState<number | null>(null);
  const refreshFlowCredits = useCallback(() => {
    void fetch(apiUrl("/api/studio/flow-credits"))
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then(({ credits }: { credits: number | null }) => setFlowCredits(credits))
      /* The last known number stays. */
      .catch(() => undefined);
  }, []);
  /* Credits also change in Google Flow itself, so look again when the person comes back. */
  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === "visible") refreshFlowCredits();
    };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [refreshFlowCredits]);
  const [openRouterModels, setOpenRouterModels] = useState<readonly ModelEntry[] | null>(null);
  const model = findKnownModel(modelId, surface, openRouterModels);
  const setSettings = useSettings((state) => state.set);

  const [history, setHistory] = useState<RunRecord[]>([]);
  const [runs, setRuns] = useState<ActiveRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [view, setView] = useState<GalleryView>(surface);
  const [author, setAuthor] = useState("all");
  const [focusNonce, setFocusNonce] = useState(0);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [localReady, setLocalReady] = useState(false);
  const [galleryCursor, setGalleryCursor] = useState<GalleryCursor | null>(null);
  const [syncServer, setSyncServer] = useState(false);
  /* Deleting drops the only copy of a run — the platform's result URLs are not
     re-derivable — so the records are held aside until the bar times out. */
  const [deleted, setDeleted] = useState<RunRecord[] | null>(null);
  const [tempOpen, setTempOpen] = useState(false);
  /* Picked runs, in the order they were picked: the count stack shows the most
     recent sheets on top, and a range extends from the last one touched. */
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState<SaveProgress | null>(null);
  const [keyConfigured, setKeyConfigured] = useState(false);
  const [keyKind, setKeyKind] = useState<KeyProvider | null>(null);
  const [storeReady, setStoreReady] = useState(false);
  const [kindReady, setKindReady] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [activeTeamId, setActiveTeamId] = useState<number | null>(null);
  const [teams, setTeams] = useState<{ id: number; name: string; role: "team_admin" | "member" }[]>([]);
  const [creditAlerts, setCreditAlerts] = useState(0);
  const [teamBalance, setTeamBalance] = useState<number | null>(null);
  const [pendingInvites, setPendingInvites] = useState(0);
  const modelBySurface = useActive((state) => state.modelBySurface);
  const [keysOpen, setKeysOpen] = useState(false);

  const galleryRef = useRef<HTMLDivElement>(null);
  const rangeAnchor = useRef<number | null>(null);
  const visibleRef = useRef<RunRecord[]>([]);
  /* Presses number their own skeletons, so two batches in flight together can
     never claim the same tile. */
  const press = useRef(0);
  const alive = useRef(true);
  const freshTimers = useRef<number[]>([]);
  const historyRef = useRef(history);
  historyRef.current = history;
  /* One gallery write at a time. A save that started before a delete must not
     be the one that lands last, or the removed run is written back. */
  const gallerySave = useRef({ running: false, pending: false });
  const tombstones = useRef(new Set<string>());
  const paging = useRef(false);
  const userIdRef = useRef<number | null>(null);
  const usernameRef = useRef<string | null>(null);
  const teamIdRef = useRef<number | null>(null);
  /** Workspace whose gallery has finished loading. Saves wait for this so a switch cannot write the previous gallery into the next workspace. */
  const loadedTeamRef = useRef<number | null | undefined>(undefined);
  const resumedRequests = useRef(new Set<string>());
  userIdRef.current = user?.id ?? null;
  usernameRef.current = user?.username ?? null;
  teamIdRef.current = activeTeamId;

  function persistLocal(records: RunRecord[]) {
    const id = userIdRef.current;
    if (!id) return;
    void saveHistory(records, undefined, undefined, historyKeyFor(id, teamIdRef.current));
  }

  /* The model picker can cross surfaces, so the scope follows it — unless the
     visitor parked on a scope that spans both. */
  useEffect(() => {
    setView((current) => (CROSS_VIEWS.has(current) ? current : surface));
  }, [surface]);

  /* Gallery stays empty until the session is known. A guest never reads or
     writes the log, so another person's results on this browser stay hidden
     and are not wiped. A signed-in account merges this browser with the
     server copy for the same user. */
  useEffect(() => {
    loadedTeamRef.current = undefined;
    resumedRequests.current = new Set();
    if (!user) {
      setHistory([]);
      setGalleryCursor(null);
      setHistoryLoaded(false);
      setLocalReady(false);
      setSyncServer(false);
      return;
    }
    setHistory([]);
    setHistoryLoaded(false);
    setLocalReady(false);
    let live = true;
    const teamId = activeTeamId;
    void (async () => {
      const key = historyKeyFor(user.id, teamId);
      const localRead = loadHistory(undefined, undefined, key).catch(() => [] as RunRecord[]);
      const tombRead = loadTombstones(user.id, undefined, teamId);
      let remote = { records: [] as RunRecord[], nextCursor: null as GalleryCursor | null };
      let remoteOk = false;
      try {
        remote = unwrap(await loadGenerationResults(null));
        remoteOk = true;
      } catch {
        remoteOk = false;
      }
      if (!live || teamIdRef.current !== teamId) return;
      const apply = (local: RunRecord[], tombIds: string[]) => {
        tombstones.current = new Set(tombIds);
        const visible = (rows: RunRecord[]) => rows.filter((record) => !tombstones.current.has(record.id));
        const remoteVisible = visible(remote.records);
        const localVisible = visible(local);
        const keptLocal = remoteOk
          ? localVisible.filter((record) => record.status === "running" && !remoteVisible.some((row) => row.id === record.id))
          : localVisible;
        loadedTeamRef.current = teamId;
        setGalleryCursor(remoteOk ? remote.nextCursor : null);
        setHistory(mergeHistory(remoteVisible, keptLocal));
        setSyncServer(remoteOk);
        setHistoryLoaded(true);
      };
      apply([], []);
      const [local, tombIds] = await Promise.all([localRead, tombRead]);
      if (!live || teamIdRef.current !== teamId) return;
      apply(local, tombIds);
      setLocalReady(true);
    })();
    return () => {
      live = false;
    };
  }, [user, activeTeamId]);

  const loadOlder = useCallback(() => {
    const cursor = galleryCursor;
    if (!cursor || !user || paging.current) return;
    paging.current = true;
    const teamId = activeTeamId;
    void loadGenerationResults(cursor)
      .then(unwrap)
      .then((page) => {
        if (teamIdRef.current !== teamId) return;
        setGalleryCursor(page.nextCursor);
        setHistory((current) => {
          const have = new Set(current.map((record) => record.id));
          const added = page.records.filter(
            (record) => !have.has(record.id) && !tombstones.current.has(record.id),
          );
          if (added.length === 0) return current;
          return [...current, ...added].sort((a, b) => b.createdAt - a.createdAt);
        });
      })
      .catch(() => undefined)
      .finally(() => {
        paging.current = false;
      });
  }, [activeTeamId, galleryCursor, user]);

  useEffect(() => {
    if (!historyLoaded || !user || loadedTeamRef.current !== activeTeamId) return;
    if (localReady) void saveHistory(history, undefined, undefined, historyKeyFor(user.id, activeTeamId));
    if (!syncServer) return;
    const userId = user.id;
    const teamId = activeTeamId;

    const flush = () => {
      if (teamIdRef.current !== teamId || loadedTeamRef.current !== teamId) return;
      if (gallerySave.current.running) {
        gallerySave.current.pending = true;
        return;
      }
      gallerySave.current.running = true;
      gallerySave.current.pending = false;
      const snapshot = historyRef.current.filter((record) => !tombstones.current.has(record.id));
      const removed = [...tombstones.current];
      void saveGenerationResults(snapshot, removed)
        .then(unwrap)
        .then((saved) => {
          if (!alive.current || userIdRef.current !== userId || teamIdRef.current !== teamId) return;
          if (alive.current && userIdRef.current === userId && teamIdRef.current === teamId && teamId == null) {
            const sent = new Set(snapshot.map((record) => record.id));
            let cleared = false;
            for (const id of [...tombstones.current]) {
              if (!sent.has(id)) {
                tombstones.current.delete(id);
                cleared = true;
              }
            }
            if (cleared) void saveTombstones(userId, tombstones.current, undefined, teamIdRef.current);
          }
          setHistory((current) => applySavedMedia(current, saved));
        })
        .catch(() => {
          /* The local log still saved; the next successful load can retry. */
        })
        .finally(() => {
          gallerySave.current.running = false;
          if (gallerySave.current.pending && alive.current && userIdRef.current === userId) flush();
        });
    };

    flush();
  }, [historyLoaded, localReady, history, user, syncServer]);

  useEffect(() => {
    if (!historyLoaded || !user || activeTeamId == null) return;
    let live = true;
    const teamId = activeTeamId;
    let queued = false;
    const pull = () => {
      void loadGenerationResults(null)
        .then(unwrap)
        .then((page) => {
          if (!live || teamIdRef.current !== teamId) return;
          const remote = page.records;
          window.dispatchEvent(new Event("ohf-gallery-refresh"));
          setHistory((current) => {
            const byId = new Map(current.map((record) => [record.id, record]));
            for (const record of remote) {
              if (tombstones.current.has(record.id)) continue;
              byId.set(record.id, mergeTeamFavorite(byId.get(record.id), record, userIdRef.current));
            }
            const next = [...byId.values()].filter((record) => !tombstones.current.has(record.id));
            next.sort((a, b) => b.createdAt - a.createdAt);
            return next;
          });
        })
        .catch(() => undefined);
    };
    const source = new EventSource(apiUrl(`/api/studio/gallery?team=${teamId}`));
    source.onmessage = () => {
      if (queued) return;
      queued = true;
      window.setTimeout(() => {
        queued = false;
        if (live) pull();
      }, 300);
    };
    return () => {
      live = false;
      source.close();
    };
  }, [activeTeamId, historyLoaded, user]);

  useEffect(() => {
    void getAuthState()
      .then(unwrap)
      .then((state) => {
        setUser(state.user);
        setActiveTeamId(state.activeTeamId);
        setTeams(state.teams);
        setCreditAlerts(state.creditAlerts);
        setPendingInvites(state.pendingInvites);
        setTeamBalance(state.teamBalance);
        setKeyConfigured(state.hasApiKey);
        if (state.user) {
          const flowRead = readMyFlowConnection()
            .then(unwrap)
            .then(({ phase, account }) => {
              if (!account || (phase !== "connected" && phase !== "checking")) return [];
              setFlowCredits(account.credits);
              refreshFlowCredits();
              return account.models;
            })
            .catch((): ModelEntry[] => [])
            .then((models) => {
              installFlowModels(models);
              setFlowModels(models);
              return models;
            });
          return platformKeyKind().then(unwrap).then((kind) => {
            setKeyKind(kind);
            setKindReady(true);
            if (state.hasApiKey || state.activeTeamId != null) return;
            void flowRead.then((models) => {
              if (models.length === 0) setKeysOpen(true);
            });
          });
        }
        setFlowModels([]);
        setKeyKind(null);
        setKindReady(true);
      })
      .catch(() => {
        setFlowModels((current) => current ?? []);
        setKindReady(true);
      });
  }, []);

  useEffect(() => {
    if (useActive.persist.hasHydrated()) setStoreReady(true);
    return useActive.persist.onFinishHydration(() => setStoreReady(true));
  }, []);

  useEffect(() => {
    if (!kindReady || keyKind === "higgsfield") return;
    let live = true;
    void loadModelRoster()
      .then(unwrap)
      .then((models) => {
        if (!live) return;
        installRoster(models);
        window.sessionStorage.setItem("ohf.model-roster", JSON.stringify(models));
        setOpenRouterModels(models);
      })
      .catch(() => {
        if (live) setOpenRouterModels(modelsFor("openrouter"));
      });
    return () => {
      live = false;
    };
  }, [keyKind, kindReady]);

  useEffect(() => {
    if (!storeReady || !kindReady) return;
    if (flowWanted && surface !== "audio" && !flowModels) return;
    const normal = keyKind === "higgsfield" ? modelsFor("higgsfield") : openRouterModels;
    const next = preferredModel(surface, normal ?? [], flowModels ?? []);
    if (next && next.id !== modelId) setModel(next.id);
  }, [flowModels, flowWanted, keyKind, kindReady, modelBySurface, modelId, openRouterModels, setModel, storeReady, surface]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopWatching();
      for (const timer of freshTimers.current) clearTimeout(timer);
    };
  }, []);

  /* Each arrival blooms on its own clock: a batch lands over several seconds,
     and one shared timer would cut the last tile's entrance short. */
  const markFresh = useCallback((ids: string[]) => {
    setFreshIds((prev) => [...prev, ...ids]);
    freshTimers.current.push(
      window.setTimeout(
        () => setFreshIds((prev) => prev.filter((id) => !ids.includes(id))),
        900,
      ),
    );
  }, []);

  /* One watch per platform request, used both by Generate and by a reload that
     found running rows already in the log. */
  const resume = useCallback(
    async (requestId: string, draft: RunDraft) => {
      try {
        /* The clock starts when the watch does, not when the run was submitted:
           a tab reopened an hour later must still be able to pick a finished
           run up rather than time out on the first round. */
        const status = await watchRequest(requestId, {
          deadline: Date.now() + POLL_DEADLINE_MS,
        });
        if (!alive.current) return;
        const records = terminalRows(requestId, draft, status);
        setHistory((prev) => {
          const next = replaceRequest(prev, requestId, records);
          persistLocal(next);
          return next;
        });
        if (isFlowModel(draft.modelId)) refreshFlowCredits();
        markFresh(records.filter((record) => record.status === "completed").map((record) => record.id));
        void getAuthState().then(unwrap).then((state) => setTeamBalance(state.teamBalance)).catch(() => undefined);
        if (records.some((record) => record.status === "failed")) {
          const failure = records[0]?.error ?? "the platform reported a failure";
          setError(
            (prev) =>
              prev ??
              /* Flow may have made and charged for it, so this never says "retry". */
              (isFlowModel(draft.modelId)
                ? `Google Flow: ${failure}`
                : `Run not delivered — ${failure}. Adjust the prompt or settings and retry.`),
          );
        }
      } catch (caught) {
        if (!alive.current) return;
        /* "Could not ask" is not "the platform failed it". The run stays as it
           is and the server keeps following the job, so it is never rewritten
           as a failure by a dropped poll or a restarting server. */
        if (caught instanceof WatchAbandonedError) {
          setError(
            (prev) =>
              prev ??
              "Still rendering — the server is following this run and it will appear here when it finishes.",
          );
          return;
        }
        const message = describeError(caught, draft.modelId);
        if (message.includes("Sign in")) {
          window.location.href = apiUrl("/login");
          return;
        }
        if (teamIdRef.current == null && message.includes("platform key")) setKeysOpen(true);
        setError((prev) => prev ?? message);
      }
    },
    [markFresh, refreshFlowCredits],
  );

  /* After the log hydrates, pick up any request that was still on the platform
     when the last session died. Generate starts its own watch; this is the
     refresh path. */
  useEffect(() => {
    if (!historyLoaded) return;
    const groups = new Map<string, RunRecord[]>();
    for (const record of historyRef.current) {
      if (record.status !== "running" || !record.requestId) continue;
      /* A teammate's Flow run answers only to them. Its tile arrives with the team gallery. */
      const mine = !record.createdBy || !usernameRef.current || record.createdBy === usernameRef.current;
      if (isFlowModel(record.modelId) && !mine) continue;
      const rows = groups.get(record.requestId) ?? [];
      rows.push(record);
      groups.set(record.requestId, rows);
    }
    for (const [requestId, rows] of groups) {
      if (resumedRequests.current.has(requestId)) continue;
      resumedRequests.current.add(requestId);
      const draft = draftOf(rows[0]!);
      void resume(requestId, { ...draft, createdBy: draft.createdBy ?? usernameRef.current ?? undefined });
    }
  }, [historyLoaded, history, resume]);

  const visible = useMemo(() => {
    const live = history.filter((record) => record.archived !== true);
    const known = new Set(history.flatMap((record) => (record.createdBy ? [record.createdBy] : [])));
    const authorFilter = author !== "all" && known.has(author) ? author : "all";
    const byAuthor = (records: RunRecord[]) =>
      records.filter((record) => matchesAuthor(record, authorFilter, user?.username ?? null));
    if (view === "archive") return history.filter((record) => record.archived === true);
    if (view === "favorites") {
      return live.filter((record) => keptBy(record, user?.id ?? null, activeTeamId != null));
    }
    if (view === "assets") return byAuthor(live);
    return byAuthor(live.filter((record) => record.surface === view));
  }, [activeTeamId, author, history, user?.id, user?.username, view]);

  const authors = useMemo(() => {
    const names = new Set<string>();
    for (const record of history) {
      if (record.createdBy) names.add(record.createdBy);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [history]);

  useEffect(() => {
    if (!user) return;
    const stored = window.localStorage.getItem(`ohf.gallery.author.${user.id}`);
    setAuthor(stored && stored.length > 0 ? stored : "all");
  }, [user?.id]);

  const pickAuthor = useCallback(
    (next: string) => {
      setAuthor(next);
      if (user) window.localStorage.setItem(`ohf.gallery.author.${user.id}`, next);
    },
    [user],
  );

  const keepUnface = useCallback((record: RunRecord) => {
    setHistory((prev) => {
      const next = [record, ...prev];
      persistLocal(next);
      return next;
    });
  }, []);

  const switchView = useCallback(
    (next: GalleryView) => {
      setView(next);
      galleryRef.current?.scrollTo({ top: 0 });
      if (next !== "image" && next !== "video" && next !== "audio") return;
      if (next === surface) return;
      const normal = keyKind === "higgsfield" ? modelsFor("higgsfield") : (openRouterModels ?? modelsFor("openrouter"));
      const pick = preferredModel(next, normal, flowModels ?? []);
      if (pick) setModel(pick.id);
    },
    [flowModels, keyKind, openRouterModels, setModel, surface],
  );

  /* Presses do not wait on each other. A press snapshots its own plane, opens
     its own skeletons and keeps its own watch, so the composer is free the
     moment the tiles appear and any number of runs can be in flight. */
  const generate = useCallback(async (costUsd?: number) => {
    if (!user) {
      setError("Sign in to generate.");
      window.location.href = apiUrl("/login");
      return;
    }
    if (!keyConfigured && activeTeamId == null && !isFlowModel(model.id)) {
      setKeysOpen(true);
      setError("Add your platform key to generate.");
      return;
    }
    if (model.id !== useActive.getState().model) {
      setError("Models are still loading. Try again in a moment.");
      return;
    }
    const { surface: surfaceNow, model: modelNow, attachmentMode } = useActive.getState();
    const entryForMentions = inAttachmentMode(getModel(modelNow), attachmentMode);
    const { prompt: promptStore, media: mediaStore } = storesFor(surfaceNow);
    const mediaItems = attachedItems(entryForMentions, mediaStore.getState().items);
    const sourceBefore = promptStore.getState();
    const rebound = syncPromptMentions(sourceBefore.text, sourceBefore.mentions ?? [], mediaItems);
    if (rebound.text !== sourceBefore.text || !sameMentionList(sourceBefore.mentions ?? [], rebound.mentions)) {
      promptStore.getState().restore(rebound.text, rebound.mentions);
    }
    const preview = resolvePromptMentions({
      text: rebound.text,
      catalog: attachedMentions(entryForMentions, rebound.mentions, mediaItems),
      roles: entryForMentions.roles,
      existing: mediaItems,
    });
    const missingLabels = [...new Set(preview.chips.filter((chip) => chip.status === "missing").map((chip) => chip.label))];
    if (missingLabels.length > 0) {
      setError(
        missingLabels.length === 1
          ? `Attachment ${missingLabels[0]} tidak ditemukan.`
          : `Attachment ${missingLabels.join(", ")} tidak ditemukan.`,
      );
      return;
    }
    const plane = assemblePlane();
    if (!plane.prompt.text.trim()) return;
    const source = storesFor(useActive.getState().surface).prompt.getState();
    const mentions = source.mentions.filter((mention) => !mention.url.startsWith("blob:"));

    const entry = getModel(plane.model);
    /* The run states every setting Flow will use, not only the changed ones. */
    if (isFlowModel(entry.id)) plane.settings = parseSettings(entry, snapSettings(entry, plane.settings));
    const ratio = ratioToCss(
      plane.settings.aspectRatio,
      entry.surface === "image" ? "4 / 3" : entry.surface === "audio" ? "16 / 5" : "16 / 9",
    );
    const meta = metaOf(entry, plane.settings);
    const badge = entry.surface === "video" ? durationBadge(plane.settings) : undefined;

    /* Batch size resolves to results, not to requests. A model that carries its
       own count answers one request with that many media; every other model is
       submitted once per result. Either way the grid opens the same number of
       skeletons, and each request clears the ones it owns. */
    const native = countSetting(entry);
    const expected = native
      ? Math.max(1, Number(plane.settings[native.key]) || 1)
      : useActive.getState().batch;
    const startedAt = Date.now();
    const seq = ++press.current;
    const pending: ActiveRun[] = Array.from({ length: expected }, (_, index) => ({
      id: `pending-${seq}-${index}`,
      surface: entry.surface,
      modelLabel: entry.label,
      ratio,
      startedAt,
    }));
    const slots = native
      ? [{ skeletons: pending.map((slot) => slot.id) }]
      : pending.map((slot) => ({ skeletons: [slot.id] }));
    const draft: RunDraft = {
      surface: entry.surface,
      modelId: entry.id,
      modelLabel: entry.label,
      prompt: plane.prompt.text.trim(),
      promptRaw: source.text,
      ...(mentions.length ? { mentions } : {}),
      ratio,
      meta,
      badge,
      settings: plane.settings,
      createdAt: startedAt,
      costUsd,
      createdBy: user.username,
    };

    setError(null);
    /* Newest press on top, above whatever is still rendering from the last. */
    setRuns((prev) => [...pending, ...prev]);
    galleryRef.current?.scrollTo({ top: 0, behavior: "smooth" });

    const runOne = async (slot: { skeletons: string[] }) => {
      try {
        const hosted = await rehostDataMedia(plane);
        draft.media = durableMedia(hosted);
        const queued = unwrap(
          await submitGeneration(hosted, isFlowModel(entry.id) ? flowCreditsFor(entry, plane.settings) : null),
        );
        if (queued.immediate) {
          const rows = terminalRows(queued.requestId, draft, queued.immediate);
          setHistory((prev) => {
            const next = [...rows, ...prev];
            persistLocal(next);
            return next;
          });
          setRuns((prev) => prev.filter((active) => !slot.skeletons.includes(active.id)));
          void getAuthState().then(unwrap).then((state) => setTeamBalance(state.teamBalance)).catch(() => undefined);
          return;
        }
        setHistory((prev) => {
          const next = [...runningRows(queued.requestId, slot.skeletons.length, draft), ...prev];
          persistLocal(next);
          return next;
        });
        setRuns((prev) => prev.filter((active) => !slot.skeletons.includes(active.id)));
        await resume(queued.requestId, draft);
      } catch (caught) {
        if (!alive.current) return;
        const message = describeError(caught, entry.id);
        if (message.includes("Sign in")) {
          window.location.href = apiUrl("/login");
        } else if (activeTeamId == null && message.includes("platform key")) {
          setKeysOpen(true);
        }
        setError((prev) => prev ?? message);
      } finally {
        if (alive.current) {
          setRuns((prev) => prev.filter((active) => !slot.skeletons.includes(active.id)));
        }
      }
    };

    await Promise.all(slots.map(runOne));
  }, [activeTeamId, keyConfigured, model.id, resume, user]);

  /* Reuse restores the whole plane the run was made from — model, its dials,
     the attached inputs, then the words. A reuse that dropped the ratio and
     resolution would re-render a different picture from the same prompt. */
  const retry = useCallback(
    (record: RunRecord) => {
      let model: ReturnType<typeof getModel> | null = null;
      try {
        model = getModel(record.modelId);
      } catch {
        model = null;
      }
      if (model) {
        setModel(record.modelId);
        if (model.surface !== "audio") setFlow(isFlowModel(record.modelId));
        if (record.settings) setSettings(record.modelId, record.settings);
        const mode = attachmentModeOf(record.media ?? []);
        if (record.media?.length && hasAttachmentModes(model)) setAttachmentMode(mode);
        const { roles } = inAttachmentMode(model, mode);
        storesFor(model.surface)
          .media.getState()
          .replace(reuseAttachments(roles, record.media ?? [], record.mentions ?? []));
      }
      storesFor(record.surface)
        .prompt.getState()
        .restore(record.promptRaw ?? record.prompt, record.mentions ?? []);
      setViewerId(null);
      setError(null);
      setFocusNonce((n) => n + 1);
    },
    [setAttachmentMode, setFlow, setModel, setSettings],
  );

  const toggleFavorite = useCallback((record: RunRecord) => {
    const team = teamIdRef.current != null;
    const userId = userIdRef.current;
    setHistory((prev) =>
      prev.map((entry) =>
        entry.id === record.id ? withKept(entry, userId, team, !keptBy(entry, userId, team)) : entry,
      ),
    );
  }, []);

  const setArchived = useCallback((record: RunRecord, archived: boolean) => {
    setHistory((prev) =>
      prev.map((entry) => (entry.id === record.id ? { ...entry, archived } : entry)),
    );
  }, []);

  const deleteRuns = useCallback((records: RunRecord[]) => {
    if (records.length === 0) return;
    const ids = new Set(records.map((record) => record.id));
    for (const id of ids) tombstones.current.add(id);
    const userId = userIdRef.current;
    const teamId = teamIdRef.current;
    if (userId) void saveTombstones(userId, tombstones.current, undefined, teamId);
    if (teamId) void trashTeamGallery(records);
    setHistory((prev) => prev.filter((entry) => !ids.has(entry.id)));
    setDeleted(records);
  }, []);

  const deleteRun = useCallback((record: RunRecord) => deleteRuns([record]), [deleteRuns]);

  /* History is newest-first by construction, so the restored runs drop back
     into their own places rather than onto the top of the grid. */
  const restoreRecords = useCallback((records: RunRecord[]) => {
    if (records.length === 0) return;
    for (const record of records) tombstones.current.delete(record.id);
    const userId = userIdRef.current;
    if (userId) void saveTombstones(userId, tombstones.current, undefined, teamIdRef.current);
    if (teamIdRef.current) void restoreTeamGallery(records.map((record) => record.id));
    setHistory((prev) => {
      const here = new Set(prev.map((entry) => entry.id));
      const back = records.filter((entry) => !here.has(entry.id));
      if (back.length === 0) return prev;
      return [...prev, ...back].sort((a, b) => b.createdAt - a.createdAt);
    });
  }, []);

  const restoreDeleted = useCallback(() => {
    if (!deleted) return;
    restoreRecords(deleted);
    setDeleted(null);
  }, [deleted, restoreRecords]);

  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(null), UNDO_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDeleted(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [deleted]);

  /* ---------- picking runs ----------

     The grid is in selection mode whenever something is picked, so the mode has
     no switch of its own: the checkbox that appears on hover is the way in, and
     the toolbar's cross is the way out. */

  const pickedSet = useMemo(() => new Set(selected), [selected]);
  const byId = useMemo(() => new Map(history.map((record) => [record.id, record])), [history]);
  const pickedRecords = useMemo(
    () => selected.map((id) => byId.get(id)).filter((record) => record !== undefined),
    [selected, byId],
  );

  /* The range gesture walks the scope the visitor is looking at, and the walk
     happens inside the handler — reading it from a dependency would rebuild the
     callback on every history change and re-render all forty tiles with it. */
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  /* A run that left the grid cannot stay picked — deleted, aged out of the cap,
     or released from the shelf while the Favorites scope was the one on screen.
     The toolbar counts what the visitor can still see it acting on. */
  const visibleIds = useMemo(() => new Set(visible.map((record) => record.id)), [visible]);
  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visibleIds]);

  /* Switching scope switches what "everything picked" means, so the selection
     does not travel with it. */
  useEffect(() => {
    setSelected([]);
    rangeAnchor.current = null;
  }, [view]);

  const clearPicked = useCallback(() => {
    setSelected([]);
    rangeAnchor.current = null;
  }, []);

  const togglePick = useCallback((id: string, index: number, range: boolean) => {
    const from = rangeAnchor.current;
    rangeAnchor.current = index;
    setSelected((prev) => {
      if (range && from !== null) {
        const span = visibleRef.current
          .slice(Math.min(from, index), Math.max(from, index) + 1)
          .filter((record) => record.status !== "running")
          .map((record) => record.id);
        const held = new Set(prev);
        return [...prev, ...span.filter((entry) => !held.has(entry))];
      }
      return prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id];
    });
  }, []);

  /* Escape leaves the selection the way it leaves every other transient layer
     in the studio. The viewer owns the key while it is open. */
  useEffect(() => {
    if (selected.length === 0 || viewerId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearPicked();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selected.length, viewerId, clearPicked]);

  /* One keep for the whole selection: if every picked run is already kept the
     press releases them, which is what a pressed control has to mean. */
  const favoritePicked = useCallback(() => {
    const ids = new Set(selected);
    const team = teamIdRef.current != null;
    const userId = userIdRef.current;
    const keep = !pickedRecords.every((record) => keptBy(record, userId, team));
    setHistory((prev) =>
      prev.map((entry) => (ids.has(entry.id) ? withKept(entry, userId, team, keep) : entry)),
    );
  }, [selected, pickedRecords]);

  const teamRole = teams.find((team) => team.id === activeTeamId)?.role;
  const managesTeamGallery =
    activeTeamId == null || teamRole === "team_admin" || hasStudioAdminAccess(user?.role ?? "user");
  const ownsRun = useCallback(
    (record: RunRecord) => {
      if (managesTeamGallery) return true;
      return Boolean(record.createdBy) && record.createdBy === user?.username;
    },
    [managesTeamGallery, user?.username],
  );
  const deletePicked = useCallback(() => {
    deleteRuns(pickedRecords.filter(ownsRun));
    clearPicked();
  }, [deleteRuns, ownsRun, pickedRecords, clearPicked]);

  /* One run, saved from its card. The provider's CDN link is tried first and
     the archived copy second; only when both refuse is the run unsaved. The
     refusal is reported through the strip the composer already reserves for it
     — a 32px button on a picture has no room to explain itself, and the
     viewer's own Download states what to do next. */
  const downloadRun = useCallback(async (record: RunRecord) => {
    const sources = sourcesFor(record, 0);
    if (!sources.primary) return;
    const ok = await saveFile(sources.primary, fileNameFor(record, 0), sources.fallback ?? undefined);
    if (!ok) {
      setError(
        "Neither the CDN nor the archived copy could be read, so this run could not be saved. Open it to save it from the browser instead.",
      );
    }
  }, []);

  /* Saved one at a time on purpose: browsers throttle a burst of downloads into
     a single "allow multiple files?" prompt and drop the rest, and a sequence is
     the only version that can report how far it got. */
  const downloadPicked = useCallback(async () => {
    const files = pickedRecords.filter((record) => record.urls[0]);
    if (files.length === 0) return;
    setSaving({ done: 0, total: files.length });
    let refused = 0;
    for (const [index, record] of files.entries()) {
      const sources = sourcesFor(record, 0);
      const ok = await saveFile(
        sources.primary,
        fileNameFor(record, index),
        sources.fallback ?? undefined,
      );
      if (!ok) refused++;
      setSaving({ done: index + 1, total: files.length });
    }
    setSaving(null);
    if (refused > 0) {
      setError(
        refused === files.length
          ? "Neither the CDN nor the archived copy could be read, so nothing could be saved. Open a run to save it from the browser instead."
          : `${refused} of ${files.length} files could not be saved — neither their CDN link nor the archived copy could be read. Open those runs to save them from the browser.`,
      );
    }
  }, [pickedRecords]);

  /* An empty-gallery starter loads the composer and hands the visitor the
     caret; pressing Generate stays their call. */
  const applyStarter = useCallback(
    (text: string) => {
      storesFor(surface).prompt.getState().restore(text, []);
      setError(null);
      setFocusNonce((n) => n + 1);
    },
    [surface],
  );

  const openViewer = useCallback((id: string) => setViewerId(id), []);
  const openKeys = useCallback(() => {
    if (!user) {
      window.location.href = apiUrl("/login");
      return;
    }
    setKeysOpen(true);
  }, [user]);
  const runGenerate = useCallback((costUsd?: number) => void generate(costUsd), [generate]);
  const downloadSelection = useCallback(() => void downloadPicked(), [downloadPicked]);
  const dismissDeleted = useCallback(() => setDeleted(null), []);
  const viewerItem = viewerId
    ? (history.find((record) => record.id === viewerId && record.status !== "running") ?? null)
    : null;

  /* The walk follows the scope on screen, not the whole log: arrowing out of
     the viewer never lands on a run the grid behind it is not showing. At
     either end there is no neighbour to hand down, and the step goes quiet. */
  const viewable = useMemo(
    () => visible.filter((record) => record.status !== "running"),
    [visible],
  );
  const prevRun = viewerId ? stepRun(viewable, viewerId, -1) : null;
  const nextRun = viewerId ? stepRun(viewable, viewerId, 1) : null;

  const runsHere = useMemo(() => {
    const known = authors.includes(author);
    const authorFilter = author !== "all" && known ? author : "all";
    const showOwn = authorFilter === "all" || authorFilter === user?.username;
    if (!showOwn) return [];
    return runs.filter((active) => view === "assets" || active.surface === view);
  }, [author, authors, runs, user?.username, view]);
  const busy = runs.length > 0 || history.some((record) => record.status === "running");

  return (
    <div className={`ohf ${fontClassName}`} style={{ "--ohf-grain": GRAIN_URI } as React.CSSProperties}>
      <div className="ohf-shell">
        <main className="ohf-main">
          <Topbar
            view={view}
            onView={switchView}
            busy={busy}
            keyConfigured={keyConfigured}
            teamBalance={teamBalance}
            flowCredits={flowCredits}
            onKeys={openKeys}
            user={user}
            creditAlerts={creditAlerts}
            pendingInvites={pendingInvites}
            workspaceName={teams.find((team) => team.id === activeTeamId)?.name ?? "Personal"}
            onTeamChanged={() => {
              void getAuthState()
                .then(unwrap)
                .then(async (state) => {
                  setActiveTeamId(state.activeTeamId);
                  setTeams(state.teams);
                  setCreditAlerts(state.creditAlerts);
                  setPendingInvites(state.pendingInvites);
                  setTeamBalance(state.teamBalance);
                  setKeyKind(await platformKeyKind().then(unwrap));
                })
                .catch(() => undefined);
            }}
            onLogout={() => {
              void logoutAccount().then(unwrap).then(() => {
                setUser(null);
                setFlowModels([]);
                setFlowCredits(null);
                setKeyConfigured(false);
                setKeyKind(null);
                setKeysOpen(false);
              });
            }}
            onTemp={() => {
              if (!user) {
                window.location.href = apiUrl("/login");
                return;
              }
              setTempOpen(true);
            }}
          />

          {view === "timeline" ? (
            <Timeline history={history} ready={historyLoaded} authors={authors} team={activeTeamId != null} viewerName={user?.username ?? null} />
          ) : view === "compare" ? (
            <Compare history={history} ready={historyLoaded} authors={authors} team={activeTeamId != null} viewerName={user?.username ?? null} />
          ) : view === "unface" ? (
            <UnFace history={history} onSaved={keepUnface} author={authors.includes(author) ? author : "all"} viewerName={user?.username ?? null} />
          ) : (
            <Gallery
              view={view}
              surface={surface}
              items={visible}
              runs={runsHere}
              freshIds={freshIds}
              picked={pickedSet}
              onOpen={openViewer}
              onPick={togglePick}
              onReuse={retry}
              onFavorite={toggleFavorite}
              onArchive={setArchived}
              onDownload={downloadRun}
              onDelete={deleteRun}
              canDelete={ownsRun}
              onStarter={applyStarter}
              onNearEnd={loadOlder}
              authors={authors}
              author={authors.includes(author) ? author : "all"}
              onAuthor={pickAuthor}
              userId={user?.id ?? null}
              team={activeTeamId != null}
              galleryRef={galleryRef}
            />
          )}

          {!PANEL_VIEWS.has(view) && (
          <Composer
            surface={surface}
            model={model}
            keyKind={keyKind}
            flowModels={flowModels}
            generating={busy}
            error={error}
            focusNonce={focusNonce}
            history={history}
            favoriteUserId={user?.id ?? null}
            team={activeTeamId != null}
            author={authors.includes(author) ? author : "all"}
            viewerName={user?.username ?? null}
            onLoadOlder={loadOlder}
            selecting={selected.length > 0}
            selection={
              <SelectionBar
                records={pickedRecords}
                saving={saving}
                onDownload={downloadSelection}
                onFavorite={favoritePicked}
                onDelete={deletePicked}
                onClose={clearPicked}
                isKept={(record) => keptBy(record, user?.id ?? null, activeTeamId != null)}
              />
            }
            onError={setError}
            onGenerate={runGenerate}
            notice={
              deleted && (
                <UndoBar
                  records={deleted}
                  onUndo={restoreDeleted}
                  onDismiss={dismissDeleted}
                />
              )
            }
          />
          )}
        </main>

        {viewerItem && (
          <Viewer
            item={viewerItem}
            onPrev={prevRun ? () => setViewerId(prevRun.id) : undefined}
            onNext={nextRun ? () => setViewerId(nextRun.id) : undefined}
            onClose={() => setViewerId(null)}
            onReuse={() => retry(viewerItem)}
            onFavorite={() => toggleFavorite(viewerItem)}
            kept={keptBy(viewerItem, user?.id ?? null, activeTeamId != null)}
            /* The viewer is released along with the run, so undoing the
               delete restores it to the grid and not back over the studio. */
            onDelete={() => {
              setViewerId(null);
              deleteRun(viewerItem);
            }}
            canDelete={ownsRun(viewerItem)}
            showStorage={hasStudioAdminAccess(user?.role ?? "user")}
          />
        )}
        {tempOpen && (
          <TempPanel
            live={activeTeamId != null}
            canManageAll={managesTeamGallery}
            viewerName={user?.username ?? ""}
            onClose={() => setTempOpen(false)}
            onRestore={restoreRecords}
          />
        )}
        {keysOpen && (
          <KeyModal
            configured={keyConfigured}
            onClose={() => setKeysOpen(false)}
            onSaved={() => {
              setKeyConfigured(true);
              setKeysOpen(false);
              setError(null);
              void platformKeyKind().then(unwrap).then(setKeyKind);
            }}
            onCleared={() => {
              setKeyConfigured(false);
              void platformKeyKind().then(unwrap).then(setKeyKind);
            }}
          />
        )}
      </div>
    </div>
  );
}

/* Deletion's receipt, in the strip the composer already reserves for the
   generation error — the studio gains no second floating layer. The hairline
   drains across the bar so the window to change your mind is visible, not
   guessed at. */
function UndoBar({
  records,
  onUndo,
  onDismiss,
}: {
  records: RunRecord[];
  onUndo: () => void;
  onDismiss: () => void;
}) {
  const one = records.length === 1 ? records[0] : null;
  /* The words name the run to the person who wrote them; the model does not —
     a grid made on one model reads back as the same label over and over. Runs
     submitted without a prompt keep the model as their only name. The verb
     leads so a long prompt loses its tail to the ellipsis, not the sentence. */
  const subject = one
    ? one.prompt
      ? `“${one.prompt}”`
      : `${one.modelLabel} run`
    : `${records.length} runs`;

  return (
    <div className="ohf-undo" role="status">
      <span
        className="ohf-undo-drain"
        style={{ animationDuration: `${UNDO_MS}ms` }}
        aria-hidden
      />
      <span className="ohf-undo-text">{`Moved ${subject} to Temp`}</span>
      <button type="button" className="ohf-undo-act" onClick={onUndo}>
        <UndoIcon />
        Undo
      </button>
      <button
        type="button"
        className="ohf-icon-btn ohf-icon-btn--ghost"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
}
