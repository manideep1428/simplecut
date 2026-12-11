import { describe, expect, it } from "bun:test";
import {
	clampSidebarWidth,
	DEFAULT_GEMINI_SIDEBAR_WIDTH,
	DEFAULT_GEMINI_SIDEBAR_WIDTH_RATIO,
	getDefaultSidebarWidth,
	MAX_GEMINI_SIDEBAR_WIDTH_RATIO,
	MIN_GEMINI_SIDEBAR_WIDTH,
} from "../constants";
import { useGeminiChatStore } from "../chat-store";

describe("AI Chat Sidebar Width & Resizing", () => {
	it("has correct big default (40%) and limit constants", () => {
		expect(DEFAULT_GEMINI_SIDEBAR_WIDTH_RATIO).toBe(0.4); // 40% of viewport width
		expect(MAX_GEMINI_SIDEBAR_WIDTH_RATIO).toBe(0.4); // strictly capped at 40%
		expect(MIN_GEMINI_SIDEBAR_WIDTH).toBe(280);

		// Default width on 1440px is 576px (40%)
		expect(DEFAULT_GEMINI_SIDEBAR_WIDTH).toBe(576);

		// Default width calculation per viewport
		expect(getDefaultSidebarWidth(1920)).toBe(768); // 40% on 1920px screen
		expect(getDefaultSidebarWidth(1440)).toBe(576); // 40% on 1440px screen
		expect(getDefaultSidebarWidth(1280)).toBe(512); // 40% on 1280px screen
		expect(getDefaultSidebarWidth(1000)).toBe(400); // 40% on 1000px screen
	});

	describe("clampSidebarWidth()", () => {
		it("strictly clamps width to at most 40% of window width on 1920px screen", () => {
			const windowWidth = 1920;
			const expectedMax = Math.floor(1920 * 0.4); // 768px

			expect(clampSidebarWidth(1000, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(800, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(769, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(768, windowWidth)).toBe(768);
			expect(clampSidebarWidth(500, windowWidth)).toBe(500);
			expect(clampSidebarWidth(384, windowWidth)).toBe(384);
		});

		it("strictly clamps width to at most 40% on 1440px screen", () => {
			const windowWidth = 1440;
			const expectedMax = Math.floor(1440 * 0.4); // 576px

			expect(clampSidebarWidth(700, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(577, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(576, windowWidth)).toBe(576);
			expect(clampSidebarWidth(450, windowWidth)).toBe(450);
		});

		it("strictly clamps width to at most 40% on 1000px screen", () => {
			const windowWidth = 1000;
			const expectedMax = Math.floor(1000 * 0.4); // 400px

			expect(clampSidebarWidth(500, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(450, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(400, windowWidth)).toBe(400);
			expect(clampSidebarWidth(350, windowWidth)).toBe(350);
		});

		it("enforces minimum usable width", () => {
			const windowWidth = 1920;

			expect(clampSidebarWidth(100, windowWidth)).toBe(MIN_GEMINI_SIDEBAR_WIDTH);
			expect(clampSidebarWidth(200, windowWidth)).toBe(MIN_GEMINI_SIDEBAR_WIDTH);
			expect(clampSidebarWidth(279, windowWidth)).toBe(MIN_GEMINI_SIDEBAR_WIDTH);
			expect(clampSidebarWidth(280, windowWidth)).toBe(280);
		});

		it("handles small viewports safely", () => {
			const windowWidth = 700;
			const expectedMax = Math.floor(700 * 0.4); // 280px

			expect(clampSidebarWidth(400, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(300, windowWidth)).toBe(expectedMax);
			expect(clampSidebarWidth(280, windowWidth)).toBe(280);
		});
	});

	describe("useGeminiChatStore sidebar state", () => {
		it("initializes with big default sidebar width (576px / 40%)", () => {
			expect(useGeminiChatStore.getState().sidebarWidth).toBe(DEFAULT_GEMINI_SIDEBAR_WIDTH);
			expect(useGeminiChatStore.getState().isSidebarResizing).toBe(false);
		});

		it("updates sidebar width and resizing status", () => {
			useGeminiChatStore.getState().setSidebarWidth(520);
			expect(useGeminiChatStore.getState().sidebarWidth).toBe(520);

			useGeminiChatStore.getState().setSidebarResizing(true);
			expect(useGeminiChatStore.getState().isSidebarResizing).toBe(true);

			useGeminiChatStore.getState().setSidebarResizing(false);
			expect(useGeminiChatStore.getState().isSidebarResizing).toBe(false);
		});

		it("resets sidebar width back to 40% of viewport width", () => {
			useGeminiChatStore.getState().setSidebarWidth(300);
			expect(useGeminiChatStore.getState().sidebarWidth).toBe(300);

			useGeminiChatStore.getState().resetSidebarWidth();
			expect(useGeminiChatStore.getState().sidebarWidth).toBe(DEFAULT_GEMINI_SIDEBAR_WIDTH);
		});
	});
});
