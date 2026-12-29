"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";

import { modelsFor } from "@/generation/catalog";
import { withBasePath } from "@/base-path";
import { installRoster } from "@/generation/catalog/roster";
import type { ModelEntry, Surface } from "@/generation/catalog";
import { loadModelRoster } from "@/generation/roster-actions";
import type { KeyProvider } from "@/generation/credentials";
import { useActive } from "@/generation/stores/active";
import { unwrap } from "@/lib/action-result";
import { listModelMarks } from "@/models/actions";
import { MODEL_MARK_LABELS, sortModelsByMark, type ModelMark } from "@/models/marks";

import { swatchFor } from "./artwork";
import { SURFACE_LABELS, describeModel } from "./data";
import { CheckIcon, CloseIcon, SearchIcon } from "./icons";
import { ModelIcon, modelIconSrc } from "./model-icon";

export function ModelPicker({
  selectedId,
  surface,
  keyKind,
  flowModels,
  onPick,
  onClose,
}: {
  selectedId: string;
  surface: Surface;
  keyKind: KeyProvider | null;
  /** Null while the Google Flow account is still being read. */
  flowModels: readonly ModelEntry[] | null;
  onPick: (model: ModelEntry) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [marks, setMarks] = useState<Partial<Record<string, ModelMark>>>({});
  const [roster, setRoster] = useState<readonly ModelEntry[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void listModelMarks()
      .then(unwrap)
      .then((next) => {
        if (live) setMarks(next);
      })
      .catch(() => {
        if (live) setMarks({});
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (keyKind === "higgsfield") return;
    let live = true;
    void loadModelRoster()
      .then(unwrap)
      .then((models) => {
        if (!live) return;
        installRoster(models);
        window.sessionStorage.setItem("ohf.model-roster", JSON.stringify(models));
        setRoster(models);
      })
      .catch(() => {
        if (live) setRoster(null);
      });
    return () => {
      live = false;
    };
  }, [keyKind]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const flowWanted = useActive((state) => state.flow);
  const setFlow = useActive((state) => state.setFlow);
  const flowSide = flowWanted && surface !== "audio";
  const query = search.trim().toLowerCase();
  const source = keyKind === "higgsfield" ? modelsFor("higgsfield") : (roster ?? modelsFor("openrouter"));
  const normalHere = source.filter((model) => model.surface === surface);
  const flowHere = (flowModels ?? []).filter((model) => model.surface === surface);
  const catalog = sortModelsByMark(flowSide ? flowHere : normalHere, marks);
  /* The description is searchable too: "references", "4K" and "audio" are how
     a visitor asks for a model whose name they do not remember. */
  const models = catalog.filter(
    (model) =>
      !query || `${model.label} ${model.id} ${describeModel(model)}`.toLowerCase().includes(query),
  );

  return (
    <div
      className="ohf-popover ohf-popover--picker"
      role="dialog"
      aria-label="Models"
      /* The panel sizes itself from the whole surface catalog, not the matches,
         so its height is the same before and after every keystroke. It takes the
         longer side, so the switch does not move away from the pointer. */
      style={{ "--ohf-picker-rows": Math.max(normalHere.length, flowHere.length) } as CSSProperties}
    >
      {surface !== "audio" && (
        <div className="ohf-picker-sides" role="group" aria-label="Model source">
          {[false, true].map((flow) => (
            <button
              key={String(flow)}
              type="button"
              className="ohf-picker-side"
              aria-pressed={flowSide === flow}
              onClick={() => {
                setFlow(flow);
                setSearch("");
                if (listRef.current) listRef.current.scrollTop = 0;
              }}
            >
              {flow ? "Google Flow" : "All models"}
            </button>
          ))}
        </div>
      )}
      {/* Search leads: the catalog is long enough that typing beats scanning. */}
      <div className="ohf-picker-head">
        <span className="ohf-picker-search-ic" aria-hidden>
          <SearchIcon size={16} />
        </span>
        <input
          ref={inputRef}
          className="ohf-picker-input"
          value={search}
          placeholder="Search models"
          aria-label="Search models"
          onChange={(event) => {
            setSearch(event.target.value);
            /* A new query is a new list: it starts at its first match rather
               than wherever the previous one had been scrolled to. */
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
        />
        <button
          type="button"
          className="ohf-icon-btn ohf-icon-btn--ghost ohf-picker-close"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <CloseIcon size={13} />
        </button>
      </div>

      <div className="ohf-picker-list ohf-scroll" ref={listRef}>
        {/* The section label carries the count while searching — the one piece
            of merchandising the catalog can actually back up. */}
        <div className="ohf-pop-head ohf-picker-group">
          {query
            ? `${models.length} of ${catalog.length} ${SURFACE_LABELS[surface].toLowerCase()} models`
            : flowSide
              ? `Google Flow ${SURFACE_LABELS[surface].toLowerCase()} models`
              : `${SURFACE_LABELS[surface]} models`}
        </div>

        {flowSide && catalog.length === 0 && (
          <div className="ohf-picker-empty">
            <span className="ohf-picker-empty-title">
              {flowModels ? `No Google Flow ${SURFACE_LABELS[surface].toLowerCase()} models yet` : "Loading Google Flow models…"}
            </span>
            {flowModels && (
              <>
                <span className="ohf-picker-empty-hint">
                  Connect your Google Flow account to use its models here. If it is already connected, open the same page
                  and choose Check again.
                </span>
                <a className="ohf-btn-solid" href={withBasePath("/flow/connect")}>
                  Connect Google Flow
                </a>
              </>
            )}
          </div>
        )}

        {catalog.length > 0 && models.length === 0 && (
          <div className="ohf-picker-empty">
            <span className="ohf-picker-empty-ic">
              <SearchIcon size={15} />
            </span>
            <span className="ohf-picker-empty-title">No model matches “{search.trim()}”</span>
            <span className="ohf-picker-empty-hint">
              The {SURFACE_LABELS[surface].toLowerCase()} catalog holds {catalog.length} models.
            </span>
            <button
              type="button"
              className="ohf-btn-solid"
              onClick={() => {
                setSearch("");
                inputRef.current?.focus();
              }}
            >
              Clear search
            </button>
          </div>
        )}

        {models.map((model) => {
          const selected = model.id === selectedId;
          return (
            <button
              key={model.id}
              type="button"
              className="ohf-model-row"
              aria-current={selected || undefined}
              onClick={() => onPick(model)}
            >
              {modelIconSrc(model.id) ? (
                <span className="ohf-model-row-swatch ohf-model-row-swatch--icon">
                  <ModelIcon modelId={model.id} size={18} />
                </span>
              ) : (
                <span
                  className="ohf-model-row-swatch"
                  style={{ background: swatchFor(model.surface, model.id) }}
                >
                  <span className="ohf-grain" style={{ opacity: 0.22 }} />
                </span>
              )}
              <span className="ohf-model-row-text">
                <span className="ohf-model-row-name">
                  <span>{model.label}</span>
                  {marks[model.id] ? (
                    <span className="ohf-model-mark" data-mark={marks[model.id]}>
                      {MODEL_MARK_LABELS[marks[model.id] as ModelMark]}
                    </span>
                  ) : null}
                </span>
                <span className="ohf-model-row-desc">{describeModel(model)}</span>
              </span>
              <span className="ohf-model-row-check" aria-hidden>
                {selected && <CheckIcon />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
