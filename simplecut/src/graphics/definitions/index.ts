import { graphicsRegistry } from "../registry";
import { ellipseGraphicDefinition } from "./ellipse";
import { polygonGraphicDefinition } from "./polygon";
import { rectangleGraphicDefinition } from "./rectangle";
import { starGraphicDefinition } from "./star";
import { STUDIO_MOTION_DEFINITION } from "@/studio-layers/types";
import type { GraphicDefinition } from "../types";

const studioMotion: GraphicDefinition = {
	id: STUDIO_MOTION_DEFINITION,
	name: "HTML animation",
	keywords: [],
	params: [],
	// GraphicNode draws the source frame by timeline time.
	render: () => {},
};

const defaultGraphicDefinitions = [
	rectangleGraphicDefinition,
	ellipseGraphicDefinition,
	polygonGraphicDefinition,
	starGraphicDefinition,
];

export function registerDefaultGraphics(): void {
	if (!graphicsRegistry.has(studioMotion.id)) {
		graphicsRegistry.register({ key: studioMotion.id, definition: studioMotion });
	}
	for (const definition of defaultGraphicDefinitions) {
		if (graphicsRegistry.has(definition.id)) {
			continue;
		}
		graphicsRegistry.register({
			key: definition.id,
			definition,
		});
	}
}

export {
	ellipseGraphicDefinition,
	polygonGraphicDefinition,
	rectangleGraphicDefinition,
	starGraphicDefinition,
};
export { STROKE_ALIGN_PARAM } from "./shared";
