import { create } from "zustand";
import { persist } from "zustand/middleware";

import { getModel, isFlowModel, type AttachmentMode } from "../catalog";
import type { Surface } from "../catalog/types";
import { browserStorage } from "./browser-storage";

/** Results one press of Generate produces. Models that do not carry a count of
    their own are submitted once per result — every unit is a real platform
    request — so the ceiling is deliberately small. */
export const MAX_BATCH = 4;

type ActiveState = {
  surface: Surface;
  model: string;
  modelBySurface: Record<Surface, string>;
  /** The person wants Google Flow models. Audio has none, so it ignores this. */
  flow: boolean;
  flowBySurface: Partial<Record<Surface, string>>;
  /** What a Google Flow video starts from. Other models ignore it. */
  attachmentMode: AttachmentMode;
  batch: number;
  setModel: (id: string) => void;
  setFlow: (on: boolean) => void;
  setAttachmentMode: (mode: AttachmentMode) => void;
  setBatch: (count: number) => void;
};

export const useActive = create<ActiveState>()(
  persist(
    (set) => ({
      surface: "video",
      model: "seedance-2.5",
      modelBySurface: { image: "flux-2", video: "seedance-2.5", audio: "voxtral-mini" },
      flow: false,
      flowBySurface: {},
      attachmentMode: "frames",
      batch: 1,
      setModel: (id) => {
        const model = getModel(id);
        set((state) => {
          const side = isFlowModel(model.id) ? "flowBySurface" : "modelBySurface";
          if (
            state.model === model.id &&
            state.surface === model.surface &&
            state[side][model.surface] === model.id
          ) {
            return state;
          }
          return {
            model: model.id,
            surface: model.surface,
            [side]: { ...state[side], [model.surface]: model.id },
          };
        });
      },
      setFlow: (on) => set({ flow: on }),
      setAttachmentMode: (mode) => set({ attachmentMode: mode }),
      setBatch: (count) =>
        set((state) => {
          const batch = Math.min(MAX_BATCH, Math.max(1, Math.round(count)));
          return state.batch === batch ? state : { batch };
        }),
    }),
    {
      name: "openhiggsfield.active.v2",
      storage: browserStorage(),
      partialize: (state) => ({
        surface: state.surface,
        model: state.model,
        modelBySurface: state.modelBySurface,
        flow: state.flow,
        flowBySurface: state.flowBySurface,
        attachmentMode: state.attachmentMode,
        batch: state.batch,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        if (!state.modelBySurface?.audio) {
          state.modelBySurface = { ...state.modelBySurface, audio: "voxtral-mini" };
        }
        /* Flow models load after the account is read, so the studio settles this one. */
        if (isFlowModel(state.model)) return;
        const remembered = state.modelBySurface?.[state.surface] || state.model;
        try {
          state.setModel(remembered);
        } catch {
          /* A default entry is unknown until the model roster loads. The studio
             keeps the choice and replaces it only if the loaded roster lacks it. */
        }
      },
    },
  ),
);
