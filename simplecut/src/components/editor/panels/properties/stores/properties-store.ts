import { create } from "zustand";
import type { SelectionScope } from "../multi-selection";

interface PropertiesState {
	activeTabPerType: Record<string, string>;
	setActiveTab: (args: { elementType: string; tabId: string }) => void;
	multiScope: SelectionScope;
	setMultiScope: (args: { scope: SelectionScope }) => void;
	focusedElementId: string | null;
	setFocusedElementId: (args: { elementId: string | null }) => void;
	isTransformScaleLocked: boolean;
	setTransformScaleLocked: (args: { locked: boolean }) => void;
}

export const usePropertiesStore = create<PropertiesState>()((set) => ({
	activeTabPerType: {},
	setActiveTab: ({ elementType, tabId }) =>
		set((state) => ({
			activeTabPerType: { ...state.activeTabPerType, [elementType]: tabId },
		})),
	multiScope: "all",
	setMultiScope: ({ scope }) => set({ multiScope: scope }),
	focusedElementId: null,
	setFocusedElementId: ({ elementId }) => set({ focusedElementId: elementId }),
	isTransformScaleLocked: false,
	setTransformScaleLocked: ({ locked }) =>
		set({ isTransformScaleLocked: locked }),
}));
