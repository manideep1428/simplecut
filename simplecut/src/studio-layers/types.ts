import type { OpenverseSoundEffect } from "@/sound-effects/types";

export const STUDIO_MOTION_DEFINITION = "studio-html-animation";

export interface StudioSkill {
	id: string;
	name: string;
	instructions: string;
}

export function getActiveStudioSkill(settings?: { studioSkills?: StudioSkill[]; activeStudioSkillId?: string | null }) {
	return settings?.studioSkills?.find((skill) => skill.id === settings.activeStudioSkillId);
}

export interface HtmlMotionRecipe {
	template: string;
	part: string;
	duration: number;
	color: string;
	speed: number;
	parameters?: Record<string, string | number>;
	controls?: TemplateControl[];
}

export type TemplateControl =
	| { key: string; label: string; kind: "select"; options: string[]; initial: string }
	| { key: string; label: string; kind: "number"; min: number; max: number; step: number; initial: number }
	| { key: string; label: string; kind: "text"; initial: string };

export interface MotionAtlas {
	width: number;
	height: number;
	fps: number;
	columns: number;
	frames: number;
	url: string;
}

export interface StudioMotion {
	projectId: string;
	layerId: string;
	attempt: string;
	status: "queued" | "rendering" | "ready" | "failed";
	recipe: HtmlMotionRecipe;
	atlas?: MotionAtlas;
	error?: string;
}

interface LayerTiming {
	name?: string;
	startSeconds?: number;
}

interface LayerPosition {
	x?: number;
	y?: number;
	scale?: number;
}

export type StudioLayer =
	| (LayerTiming & LayerPosition & {
		kind: "text"; text: string; duration: number; color?: string; fontFamily?: string; fontSize?: number;
	})
	| (LayerTiming & LayerPosition & { kind: "graphic"; shape: "rectangle" | "ellipse" | "polygon" | "star"; duration: number; color?: string })
	| (LayerTiming & { kind: "sound"; query: string; effect?: OpenverseSoundEffect; gainDb?: number; error?: string })
	| (LayerTiming & LayerPosition & { kind: "html"; recipe: HtmlMotionRecipe });
