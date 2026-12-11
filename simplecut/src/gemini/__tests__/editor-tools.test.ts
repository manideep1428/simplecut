import { describe, expect, it } from "bun:test";
import {
	isTransformPrompt,
	isCaptionPrompt,
	isMusicPrompt,
	isSoundEffectPrompt,
	isRemoveAudioPrompt,
	isFaceswapPrompt,
} from "../prompt-detection";
import { GEMINI_ROUTE_MODES } from "../constants";

describe("Gemini Editor Tools Detection & Modes", () => {
	it("should include music and remove_audio in GEMINI_ROUTE_MODES", () => {
		const modeIds = GEMINI_ROUTE_MODES.map((m) => m.id);
		expect(modeIds).toContain("auto");
		expect(modeIds).toContain("veo");
		expect(modeIds).toContain("transform");
		expect(modeIds).toContain("faceswap");
		expect(modeIds).toContain("caption");
		expect(modeIds).toContain("music");
		expect(modeIds).toContain("sound_effects");
		expect(modeIds).toContain("remove_audio");
	});

	it("should detect Lyria music prompts correctly", () => {
		expect(isMusicPrompt("Create upbeat background music with 120 bpm")).toBe(true);
		expect(isMusicPrompt("Generate a relaxing lo-fi beat for this clip")).toBe(true);
		expect(isMusicPrompt("Make synthwave soundtrack from Lyria")).toBe(true);
		expect(isMusicPrompt("MusicFX background song", "auto")).toBe(true);
		expect(isMusicPrompt("Just some text", "music")).toBe(true);
		expect(isMusicPrompt("Trim video to 5 seconds")).toBe(false);
		expect(isMusicPrompt("add zoom punch on the beat at 12 seconds")).toBe(false);
		expect(isMusicPrompt("add glitch effect on the beat")).toBe(false);
	});

	it("should detect Remove Audio / Mute prompts correctly", () => {
		expect(isRemoveAudioPrompt("Remove audio from this video")).toBe(true);
		expect(isRemoveAudioPrompt("Mute this video completely")).toBe(true);
		expect(isRemoveAudioPrompt("Strip sound from the clip")).toBe(true);
		expect(isRemoveAudioPrompt("Make it a silent video")).toBe(true);
		expect(isRemoveAudioPrompt("Do something", "remove_audio")).toBe(true);
		expect(isRemoveAudioPrompt("Add subtitles to video")).toBe(false);
	});

	it("should detect Caption prompts correctly", () => {
		expect(isCaptionPrompt("Transcribe audio and add captions")).toBe(true);
		expect(isCaptionPrompt("Generate subtitles for my dialogue")).toBe(true);
		expect(isCaptionPrompt("Speech to text subtitle layer")).toBe(true);
		expect(isCaptionPrompt("Hello", "caption")).toBe(true);
		expect(isCaptionPrompt("Mute audio")).toBe(false);
	});

	it("should detect Faceswap prompts specifically", () => {
		expect(isFaceswapPrompt("Swap face with avatar")).toBe(true);
		expect(isFaceswapPrompt("Faceswap this clip")).toBe(true);
		expect(isFaceswapPrompt("Test", "faceswap")).toBe(true);
		expect(isFaceswapPrompt("Generate ambient music")).toBe(false);
	});

	it("isTransformPrompt should classify all transformation tools as transform", () => {
		expect(isTransformPrompt("Create lo-fi music")).toBe(true);
		expect(isTransformPrompt("Add a whoosh sound effect")).toBe(true);
		expect(isTransformPrompt("Mute audio track")).toBe(true);
		expect(isTransformPrompt("Generate captions")).toBe(true);
		expect(isTransformPrompt("Swap face")).toBe(true);
		expect(isTransformPrompt("Veo generate drone shot")).toBe(true);
		expect(isTransformPrompt("Hello, how are you?")).toBe(false);
	});

	it("should detect Openverse sound effect prompts without matching mute/remove sound", () => {
		expect(isSoundEffectPrompt("Search Openverse for whoosh sound effects")).toBe(true);
		expect(isSoundEffectPrompt("Add pop sfx at 2 seconds")).toBe(true);
		expect(isSoundEffectPrompt("Anything", "sound_effects")).toBe(true);
		expect(isSoundEffectPrompt("Remove sound from this video")).toBe(false);
		expect(isSoundEffectPrompt("No sound on clip")).toBe(false);
	});
});
