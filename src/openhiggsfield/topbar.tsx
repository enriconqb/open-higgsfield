"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { formatUsd } from "@/generation/estimate";
import type { PublicUser } from "@/auth/types";
import { hasStudioAdminAccess } from "@/auth/types";

import { VIEWS, VIEW_LABELS, type GalleryView } from "./data";
import { ApiTokensPanel } from "./api-tokens-panel";
import { TeamPanel } from "./team-panel";
import { AdminPanel } from "./admin-panel";
import { ModelAdminPanel } from "./model-admin-panel";
import { TemplatesPanel } from "./templates-panel";
import {
  AssetsIcon,
  ArchiveIcon,
  AudioIcon,
  ClockIcon,
  CompareIcon,
  FlowCreditsIcon,
  FormatIcon,
  HeartIcon,
  ImageIcon,
  KeyIcon,
  LockIcon,
  OpenOutIcon,
  SlidersIcon,
  TimelineIcon,
  TrashIcon,
  UserIcon,
  VideoIcon,
} from "./icons";

const VIEW_ICONS: Record<GalleryView, () => React.ReactNode> = {
  image: () => <ImageIcon />,
  video: () => <VideoIcon />,
  audio: () => <AudioIcon />,
  assets: () => <AssetsIcon />,
  favorites: () => <HeartIcon size={15} />,
  archive: () => <ArchiveIcon size={15} />,
  timeline: () => <TimelineIcon />,
  compare: () => <CompareIcon />,
  unface: () => <SlidersIcon />,
};

export function Topbar({
  view,
  onView,
  busy,
  keyConfigured,
  teamBalance,
  flowCredits,
  onKeys,
  user,
  onLogout,
  onTemp,
  creditAlerts = 0,
  pendingInvites = 0,
  workspaceName = "Personal",
  onTeamChanged,
}: {
  view: GalleryView;
  onView: (next: GalleryView) => void;
  busy: boolean;
  keyConfigured: boolean;
  /** Remaining team balance. Null in the personal workspace. */
  teamBalance: number | null;
  /** Google Flow credits left. Null when Google Flow is not connected. */
  flowCredits: number | null;
  onKeys: () => void;
  user: PublicUser | null;
  onLogout: () => void;
  onTemp: () => void;
  creditAlerts?: number;
  pendingInvites?: number;
  /** Name of the workspace currently in use. */
  workspaceName?: string;
  onTeamChanged?: () => void;
}) {
  const tabsRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [studioDialog, setStudioDialog] = useState<"models" | "templates" | "tokens" | "users" | "team" | null>(null);
  const closeStudioDialog = useCallback(() => setStudioDialog(null), []);

  /* The indicator is measured rather than derived from equal columns, so it
     morphs to each label's real width instead of padding the short ones. */
  useEffect(() => {
    const tabs = tabsRef.current;
    if (!tabs) return;
    let live = true;
    const measure = () => {
      const active = tabs.querySelector<HTMLElement>('[aria-selected="true"]');
      if (live && active) setThumb({ x: active.offsetLeft, w: active.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    // Inter swaps in after first paint and the labels resize under it.
    void document.fonts.ready.then(measure);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [view]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const from = VIEWS.indexOf(view);
      const to =
        event.key === "ArrowRight"
          ? (from + 1) % VIEWS.length
          : event.key === "ArrowLeft"
            ? (from - 1 + VIEWS.length) % VIEWS.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? VIEWS.length - 1
                : -1;
      if (to < 0) return;
      event.preventDefault();
      onView(VIEWS[to]!);
      tabsRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
    },
    [onView, view],
  );

  return (
    <div className="ohf-topbar">
      <h1 className="ohf-sr">Vicend VTA AI — AI Studio</h1>

      <div className="ohf-bar ohf-enter-1">
        <div
          className="ohf-tabs"
          role="tablist"
          aria-label="Gallery scope"
          ref={tabsRef}
          onKeyDown={onKeyDown}
        >
          <span
            className="ohf-thumb"
            data-ready={thumb !== null}
            aria-hidden
            style={
              {
                "--thumb-x": `${thumb?.x ?? 0}px`,
                "--thumb-w": `${thumb?.w ?? 0}px`,
              } as React.CSSProperties
            }
          />
          {VIEWS.map((id) => {
            const selected = view === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`ohf-tab-${id}`}
                aria-selected={selected}
                aria-controls="ohf-panel"
                tabIndex={selected ? 0 : -1}
                className="ohf-tab"
                data-view={id}
                /* Favorites is the one scope that goes icon-only on a narrow
                   pill, so its name is stated rather than left to the mark. */
                aria-label={VIEW_LABELS[id]}
                title={id === "favorites" || id === "archive" ? VIEW_LABELS[id] : undefined}
                onClick={() => onView(id)}
              >
                {VIEW_ICONS[id]()}
                <span className="ohf-tab-label">{VIEW_LABELS[id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="ohf-bar ohf-enter-1 ohf-topbar-actions">
        {user ? (
          <>
            <button
              type="button"
              className="ohf-key"
              data-busy={busy}
              data-ready={keyConfigured}
              data-balance={teamBalance != null}
              onClick={onKeys}
              aria-label={teamBalance != null ? `Team balance ${formatUsd(teamBalance)}` : keyConfigured ? "Edit platform key" : "Add platform key"}
              title={teamBalance != null ? "Team balance" : keyConfigured ? "Edit platform key" : "Add platform key"}
            >
              {teamBalance == null && <KeyIcon />}
              {teamBalance != null ? (
                <span className="ohf-key-balance">{formatUsd(teamBalance)}</span>
              ) : (
                !keyConfigured && <span className="ohf-key-text">Add key</span>
              )}
              {teamBalance == null && <span className="ohf-lamp" />}
            </button>
            {flowCredits !== null && (
              <Link
                href="/flow/connect"
                className="ohf-key ohf-key--flow"
                aria-label={`Google Flow credits left: ${flowCredits.toLocaleString("en-US")}. Open the connection page`}
                title="Google Flow credits left"
              >
                <FlowCreditsIcon />
                <span className="ohf-key-credits">{flowCredits.toLocaleString("en-US")}</span>
              </Link>
            )}
            <div className="ohf-user-menu" ref={menuRef}>
              <button
                type="button"
                className="ohf-key"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <UserIcon />
                <span className="ohf-key-text">
                  {user.username}
                  {creditAlerts + pendingInvites > 0 && (
                    <span className="ohf-alert-badge" title="Team alerts">
                      {creditAlerts + pendingInvites}
                    </span>
                  )}
                </span>
              </button>
              {menuOpen && (
                <div className="ohf-user-panel" role="menu">
                  <div className="ohf-user-workspace">
                    <button
                      type="button"
                      role="menuitem"
                      className="ohf-user-item"
                      onClick={() => {
                        setMenuOpen(false);
                        setStudioDialog("team");
                      }}
                    >
                      <UserIcon size={15} />
                      Workspace
                      <span className="ohf-workspace-badge">{workspaceName}</span>
                      {creditAlerts + pendingInvites > 0 && (
                        <span className="ohf-alert-badge">{creditAlerts + pendingInvites}</span>
                      )}
                    </button>
                  </div>
                  <Link href="/profile" role="menuitem" className="ohf-user-item" onClick={() => setMenuOpen(false)}>
                    <UserIcon size={15} />
                    Profile
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className="ohf-user-item"
                    onClick={() => {
                      setMenuOpen(false);
                      onTemp();
                    }}
                  >
                    <TrashIcon size={15} />
                    Temp
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="ohf-user-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setStudioDialog("tokens");
                    }}
                  >
                    <KeyIcon size={15} />
                    API tokens
                  </button>
                  <Link href="/flow/connect" role="menuitem" className="ohf-user-item" onClick={() => setMenuOpen(false)}>
                    <OpenOutIcon size={15} />
                    Connect Google Flow
                  </Link>
                  <Link href="/account" role="menuitem" className="ohf-user-item" onClick={() => setMenuOpen(false)}>
                    <LockIcon size={15} />
                    Change password
                  </Link>
                  <Link href="/usage" role="menuitem" className="ohf-user-item" onClick={() => setMenuOpen(false)}>
                    <ClockIcon size={15} />
                    Usage
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className="ohf-user-item"
                    onClick={() => {
                      setMenuOpen(false);
                      setStudioDialog("templates");
                    }}
                  >
                    <FormatIcon size={15} />
                    Prompt templates
                  </button>
                  {hasStudioAdminAccess(user.role) && (
                    <button
                      type="button"
                      role="menuitem"
                      className="ohf-user-item"
                      onClick={() => {
                        setMenuOpen(false);
                        setStudioDialog("users");
                      }}
                    >
                      <AssetsIcon size={15} />
                      Users management
                    </button>
                  )}
                  {hasStudioAdminAccess(user.role) && (
                    <button
                      type="button"
                      role="menuitem"
                      className="ohf-user-item"
                      onClick={() => {
                        setMenuOpen(false);
                        setStudioDialog("models");
                      }}
                    >
                      <SlidersIcon size={15} />
                      Model management
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="ohf-user-item ohf-user-item--split"
                    onClick={() => {
                      setMenuOpen(false);
                      onLogout();
                    }}
                  >
                    <OpenOutIcon size={15} />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <Link href="/login" className="ohf-key ohf-key-link" title="Sign in to generate">
            <UserIcon />
            <span className="ohf-key-text">Sign in</span>
          </Link>
        )}
      </div>
      {studioDialog === "users" && <AdminPanel onClose={closeStudioDialog} />}
      {studioDialog === "models" && <ModelAdminPanel onClose={closeStudioDialog} />}
      {studioDialog === "templates" && <TemplatesPanel onClose={closeStudioDialog} />}
      {studioDialog === "tokens" && <ApiTokensPanel onClose={closeStudioDialog} />}
      {studioDialog === "team" && (
        <TeamPanel
          onClose={closeStudioDialog}
          onChanged={() => {
            onTeamChanged?.();
          }}
        />
      )}
    </div>
  );
}
