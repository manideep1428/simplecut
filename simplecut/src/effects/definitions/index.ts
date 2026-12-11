import { effectsRegistry } from "../registry";
import { blurEffectDefinition } from "./blur";
import {
	blackAndWhiteEffectDefinition,
	colorAdjustEffectDefinition,
	filmGrainEffectDefinition,
	flashEffectDefinition,
	neonGlowEffectDefinition,
	scanlinesEffectDefinition,
	sharpenEffectDefinition,
	vignetteEffectDefinition,
} from "./filters";
import {
	chromaticAberrationEffectDefinition,
	glitchEffectDefinition,
	rgbSplitEffectDefinition,
} from "./glitches";
import {
	bounceEffectDefinition,
	fadeEffectDefinition,
	shakeEffectDefinition,
	slideEffectDefinition,
	spinEffectDefinition,
	zoomPunchEffectDefinition,
} from "./transforms";
import {
	crossfadeTransitionDefinition,
	glitchCutTransitionDefinition,
	slideLeftTransitionDefinition,
	wipeLeftTransitionDefinition,
	zoomTransitionDefinition,
} from "./transitions";

const defaultEffects = [
	// Transforms
	zoomPunchEffectDefinition,
	shakeEffectDefinition,
	slideEffectDefinition,
	fadeEffectDefinition,
	spinEffectDefinition,
	bounceEffectDefinition,
	// Glitch
	glitchEffectDefinition,
	rgbSplitEffectDefinition,
	chromaticAberrationEffectDefinition,
	// Blur
	blurEffectDefinition,
	// Colour & Filter
	colorAdjustEffectDefinition,
	vignetteEffectDefinition,
	blackAndWhiteEffectDefinition,
	sharpenEffectDefinition,
	filmGrainEffectDefinition,
	// Overlay & Text
	flashEffectDefinition,
	scanlinesEffectDefinition,
	neonGlowEffectDefinition,
	// Transitions
	crossfadeTransitionDefinition,
	wipeLeftTransitionDefinition,
	slideLeftTransitionDefinition,
	zoomTransitionDefinition,
	glitchCutTransitionDefinition,
];

export function registerDefaultEffects(): void {
	for (const definition of defaultEffects) {
		if (effectsRegistry.has(definition.type)) {
			continue;
		}
		effectsRegistry.register({
			key: definition.type,
			definition,
		});
	}
}
