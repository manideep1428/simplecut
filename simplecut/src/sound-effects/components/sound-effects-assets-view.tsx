"use client";

import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { SoundEffectsBrowser } from "./sound-effects-browser";

export function SoundEffectsAssetsView() {
	return (
		<PanelView title="Sound Effects" contentClassName="flex min-h-0 flex-1 flex-col px-2.5 pb-3 pt-1 overflow-hidden">
			<SoundEffectsBrowser />
		</PanelView>
	);
}
