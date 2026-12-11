import { describe, expect, it } from "bun:test";
import { effectsRegistry, registerDefaultEffects } from "../index";
import { getEffectsByCategory, resolveEffectPasses } from "../index";
import {
	evaluateBounce,
	evaluateFade,
	evaluateShake,
	evaluateSlide,
	evaluateSpin,
	evaluateZoomPunch,
	resolveTransformEffects,
} from "../lib/transforms";
import { isEffectEditPrompt } from "../prompt-detection";
import { EFFECT_CATEGORIES } from "../types";

describe("Effects System Registry, Transforms, Shaders & AI Prompt Routing", () => {
	it("registers all transform, glitch, blur, colour, filter, transition, overlay & text effects with MIT licences", () => {
		registerDefaultEffects();
		const all = effectsRegistry.getAll();
		expect(all.length).toBeGreaterThanOrEqual(20);

		const categories = new Set(all.map((d) => d.category));
		for (const expectedCategory of EFFECT_CATEGORIES) {
			expect(categories.has(expectedCategory)).toBe(true);
		}

		for (const def of all) {
			expect(def.licence).toBeDefined();
			expect(def.licence?.spdx).toBe("MIT");
			expect(Array.isArray(def.params)).toBe(true);
			expect(def.params.length).toBeGreaterThan(0);
		}

		expect(getEffectsByCategory({ category: "glitch" }).map((d) => d.type)).toEqual(
			expect.arrayContaining(["glitch", "rgb-split", "chromatic-aberration"]),
		);
		expect(
			getEffectsByCategory({ category: "transition" }).map((d) => d.type),
		).toEqual(
			expect.arrayContaining([
				"crossfade",
				"wipe-left",
				"slide-left",
				"zoom-transition",
				"glitch-cut",
			]),
		);
	});

	it("computes smooth transform deltas with easing curves for zoom-punch, shake, slide, fade, spin, bounce", () => {
		registerDefaultEffects();

		const punchStart = evaluateZoomPunch({
			effectParams: { intensity: 0.5, punchDuration: 0.5 },
			elapsedSeconds: 0.125,
			durationSeconds: 3,
		});
		const punchEnd = evaluateZoomPunch({
			effectParams: { intensity: 0.5, punchDuration: 0.5 },
			elapsedSeconds: 1,
			durationSeconds: 3,
		});
		expect(punchStart.scaleX).toBeGreaterThan(1.3);
		expect(punchEnd.scaleX).toBe(1);

		const shake = evaluateShake({
			effectParams: { intensity: 0.6, frequency: 20 },
			elapsedSeconds: 0.25,
			width: 1920,
			height: 1080,
		});
		expect(typeof shake.positionX).toBe("number");
		expect(typeof shake.positionY).toBe("number");

		const slideStart = evaluateSlide({
			effectParams: { direction: "left", slideDuration: 0.5, distance: 0.6 },
			elapsedSeconds: 0,
			durationSeconds: 3,
			width: 1000,
			height: 1000,
		});
		const slideEnd = evaluateSlide({
			effectParams: { direction: "left", slideDuration: 0.5, distance: 0.6 },
			elapsedSeconds: 1,
			durationSeconds: 3,
			width: 1000,
			height: 1000,
		});
		expect(slideStart.positionX).toBeCloseTo(600, 3);
		expect(slideEnd.positionX).toBeCloseTo(0, 3);

		const fadeMid = evaluateFade({
			effectParams: { fadeIn: 1, fadeOut: 1 },
			elapsedSeconds: 0.5,
			durationSeconds: 4,
		});
		expect(fadeMid.opacity).toBeGreaterThan(0.4);
		expect(fadeMid.opacity).toBeLessThan(0.6);

		const spinMid = evaluateSpin({
			effectParams: { rotations: 1, direction: "cw" },
			progress: 0.5,
		});
		expect(spinMid.rotate).toBeCloseTo(180, 3);

		const bounceMid = evaluateBounce({
			effectParams: { intensity: 0.5, bounceDuration: 0.6 },
			elapsedSeconds: 0.1,
			durationSeconds: 2,
			height: 1000,
		});
		expect(bounceMid.positionY).toBeLessThan(0);

		const resolved = resolveTransformEffects({
			effects: [
				{ id: "e1", type: "fade", params: { fadeIn: 1, fadeOut: 0 }, enabled: true },
				{ id: "e2", type: "spin", params: { rotations: 1, direction: "cw" }, enabled: false },
			],
			animations: undefined,
			localTimeTicks: 0,
			elapsedSeconds: 0.5,
			durationSeconds: 2,
			width: 1920,
			height: 1080,
		});
		expect(resolved.opacity).toBeCloseTo(0.5, 3);
		// Disabled spin effect must not affect rotation
		expect(resolved.rotate).toBe(0);
	});

	it("resolves GLSL shaderSource, u_time, u_progress and ffmpeg templates from registry definitions", () => {
		registerDefaultEffects();
		const glitch = effectsRegistry.get("glitch");
		const passes = resolveEffectPasses({
			definition: glitch,
			effectParams: { intensity: 0.8, speed: 2 },
			width: 1280,
			height: 720,
			time: 1.5,
			progress: 0.5,
		});
		expect(passes.length).toBe(1);
		expect(passes[0].shaderSource).toContain("texture2D(u_texture");
		expect(passes[0].uniforms.u_intensity).toBe(0.8);
		expect(passes[0].uniforms.u_time).toBe(1.5);
		expect(passes[0].uniforms.u_progress).toBe(0.5);

		const blur = effectsRegistry.get("blur");
		expect(blur.ffmpegTemplate?.({ intensity: 25 }, 1, 5)).toBe(
			"gblur=sigma=5.00:enable='between(t,1,5)'",
		);
	});

	it("detects natural-language effect prompts cleanly without stealing caption or music prompts", () => {
		expect(isEffectEditPrompt("add a zoom punch on the beat at 12 seconds")).toBe(true);
		expect(isEffectEditPrompt("make the glitch stronger")).toBe(true);
		expect(isEffectEditPrompt("remove all blur")).toBe(true);
		expect(isEffectEditPrompt("add crossfade transition")).toBe(true);
		expect(isEffectEditPrompt("disable camera shake")).toBe(true);

		expect(isEffectEditPrompt("can captions clors")).toBe(false);
		expect(isEffectEditPrompt("make neon captions bigger")).toBe(false);
		expect(isEffectEditPrompt("generate upbeat background music")).toBe(false);
		expect(isEffectEditPrompt("remove audio from clip")).toBe(false);
		expect(isEffectEditPrompt("faceswap the person")).toBe(false);
	});
});
