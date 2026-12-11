"use client";

import {
	useState,
	useMemo,
	useRef,
	useEffect,
	useCallback,
	type CSSProperties,
} from "react";
import { List, type RowComponentProps } from "react-window";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/editor-ui/dialog";
import { Input } from "@/components/editor-ui/input";
import { Button } from "@/components/editor-ui/button";
import { CAPTION_FONTS, ensureCaptionFontsLoaded } from "@/captions/fonts";
import { loadFullFont } from "@/fonts/google-fonts";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";
import type { FontAtlas, FontAtlasEntry } from "@/fonts/types";
import { useFontAtlas } from "@/fonts/use-font-atlas";
import { cn } from "@/utils/ui";
import { Check, ChevronDown, Search } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { TextIcon } from "@hugeicons/core-free-icons";

export const FONT_PICKER_TABS = [
	{ key: "all", label: "All fonts" },
	{ key: "captions", label: "Caption Fonts" },
	{ key: "system", label: "System" },
] as const;

export type FontPickerTab = (typeof FONT_PICKER_TABS)[number]["key"];

const CAPTION_FONT_NAMES = CAPTION_FONTS.map((font) => font.family);
const CAPTION_FONT_SET = new Set(CAPTION_FONT_NAMES);
const SYSTEM_FONT_NAMES = [...SYSTEM_FONTS].sort();

const ROW_HEIGHT = 40;
const PREVIEW_SCALE = 0.78;
const MAX_LIST_HEIGHT = 320;
const OVERSCAN = 12;

interface FontPickerProps {
	defaultValue?: string;
	displayLabel?: string;
	onValueChange?: (value: string) => void;
	onPreviewChange?: (value: string) => void;
	onCancelPreview?: () => void;
	previewText?: string;
	className?: string;
	defaultTab?: FontPickerTab;
	title?: string;
	description?: string;
}

export function FontPicker({
	defaultValue,
	displayLabel,
	onValueChange,
	onPreviewChange,
	onCancelPreview,
	previewText = "The quick brown fox jumps • 123",
	className,
	defaultTab = "all",
	title = "Select Font Family",
	description = "Hover a font to preview live, then click to apply.",
}: FontPickerProps) {
	const [open, setOpen] = useState(false);
	const [search, setSearch] = useState("");
	const [activeTab, setActiveTab] = useState<FontPickerTab>(defaultTab);
	const [hoveredFont, setHoveredFont] = useState<string | null>(null);
	const committedSelectionRef = useRef(false);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const { atlas, status, fontNames, retry: handleRetry } = useFontAtlas({
		open,
	});

	const tabFonts = useMemo(() => {
		if (activeTab === "captions") {
			return CAPTION_FONT_NAMES;
		}
		if (activeTab === "system") {
			return SYSTEM_FONT_NAMES;
		}
		const merged = new Set([
			...fontNames,
			...CAPTION_FONT_NAMES,
			...SYSTEM_FONT_NAMES,
		]);
		return [...merged].sort((a, b) => a.localeCompare(b));
	}, [activeTab, fontNames]);

	const filteredFonts = useMemo(() => {
		if (!search.trim()) return tabFonts;
		const query = search.trim().toLowerCase();
		return tabFonts.filter((name) => name.toLowerCase().includes(query));
	}, [tabFonts, search]);

	const listHeight = Math.min(
		MAX_LIST_HEIGHT,
		Math.max(ROW_HEIGHT, filteredFonts.length * ROW_HEIGHT),
	);

	const previewFamily =
		hoveredFont || defaultValue || filteredFonts[0] || "Montserrat";

	const preloadFamily = useCallback((family: string) => {
		if (!family || SYSTEM_FONTS.has(family)) return;
		if (CAPTION_FONT_SET.has(family)) {
			void ensureCaptionFontsLoaded();
		} else {
			void loadFullFont({ family });
		}
	}, []);

	const handleHover = useCallback(
		({ family }: { family: string }) => {
			setHoveredFont(family);
			preloadFamily(family);
			onPreviewChange?.(family);
		},
		[onPreviewChange, preloadFamily],
	);

	const handleSelect = useCallback(
		({ family }: { family: string }) => {
			committedSelectionRef.current = true;
			preloadFamily(family);
			onValueChange?.(family);
			setOpen(false);
		},
		[onValueChange, preloadFamily],
	);

	useEffect(() => {
		if (!open || !hoveredFont) return;
		const timer = setTimeout(() => {
			preloadFamily(hoveredFont);
		}, 80);
		return () => clearTimeout(timer);
	}, [open, hoveredFont, preloadFamily]);

	useEffect(() => {
		if (defaultValue) {
			preloadFamily(defaultValue);
		}
	}, [defaultValue, preloadFamily]);

	const handleOpenChange = useCallback(
		(nextOpen: boolean) => {
			if (nextOpen) {
				committedSelectionRef.current = false;
				setActiveTab(defaultTab);
				setHoveredFont(defaultValue ?? null);
				void ensureCaptionFontsLoaded();
			} else {
				if (!committedSelectionRef.current) {
					onCancelPreview?.();
				}
				setSearch("");
				setHoveredFont(null);
				setActiveTab(defaultTab);
			}
			setOpen(nextOpen);
		},
		[defaultTab, defaultValue, onCancelPreview],
	);

	const activeTabLabel =
		FONT_PICKER_TABS.find((t) => t.key === activeTab)?.label.toLowerCase() ??
		"fonts";

	return (
		<Dialog open={open} onOpenChange={handleOpenChange}>
			<DialogTrigger
				type="button"
				aria-label={`Select font family: ${defaultValue ?? "Select a font"}`}
				data-testid="font-picker-trigger"
				className={cn(
					"border-border bg-accent flex h-8 w-full cursor-pointer items-center justify-between gap-1.5 rounded-md border px-2.5 text-sm whitespace-nowrap focus-visible:border-primary-strong focus-visible:ring-0 focus:outline-hidden hover:bg-accent/80 transition-colors",
					className,
				)}
			>
				<div className="flex min-w-0 items-center gap-1.5">
					<span className="text-muted-foreground [&_svg]:size-3.5 shrink-0">
						<HugeiconsIcon icon={TextIcon} />
					</span>
					<span
						className="truncate"
						style={
							displayLabel
								? undefined
								: { fontFamily: `"${defaultValue || "sans-serif"}", sans-serif` }
						}
					>
						{displayLabel || defaultValue || "Select a font"}
					</span>
				</div>
				<ChevronDown className="size-3.5 shrink-0 opacity-50" />
			</DialogTrigger>

			<DialogContent
				className="max-w-lg overflow-hidden p-0 gap-0"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					searchInputRef.current?.focus();
				}}
			>
				<DialogHeader className="px-5 py-4 border-b space-y-1">
					<DialogTitle className="text-base">{title}</DialogTitle>
					<DialogDescription className="text-xs">
						{description}
					</DialogDescription>
				</DialogHeader>

				{/* Live Preview Box */}
				<div
					data-testid="font-picker-preview"
					className="flex flex-col gap-1 border-b bg-muted/30 px-5 py-3"
				>
					<div className="flex items-center justify-between text-[11px] text-muted-foreground">
						<span>Live preview</span>
						<span className="font-medium text-foreground truncate max-w-56">
							{previewFamily}
						</span>
					</div>
					<div
						className="truncate text-lg leading-snug text-foreground"
						style={{ fontFamily: `"${previewFamily}", sans-serif` }}
					>
						{previewText}
					</div>
				</div>

				<div className="border-b px-4 py-2.5">
					<div className="relative">
						<Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
						<Input
							ref={searchInputRef}
							placeholder={`Search ${activeTabLabel}...`}
							value={search}
							onChange={(event) => setSearch(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && filteredFonts.length > 0) {
									event.preventDefault();
									handleSelect({ family: filteredFonts[0] });
								}
							}}
							size="sm"
							className="w-full pl-8"
						/>
					</div>
				</div>

				<div className="flex items-center justify-between border-b px-4 bg-muted/20">
					<div className="flex items-center gap-1">
						{FONT_PICKER_TABS.map((tab) => (
							<button
								key={tab.key}
								type="button"
								className={cn(
									"px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors cursor-pointer",
									activeTab === tab.key
										? "border-primary text-foreground"
										: "border-transparent text-muted-foreground hover:text-foreground",
								)}
								onClick={() => setActiveTab(tab.key)}
							>
								{tab.label}
							</button>
						))}
					</div>
					<span className="text-[11px] text-muted-foreground tabular-nums">
						{filteredFonts.length} font{filteredFonts.length === 1 ? "" : "s"}
					</span>
				</div>

				{activeTab === "all" && status === "loading" && (
					<div className="border-b bg-muted/10 px-4 py-1.5 text-[11px] text-muted-foreground">
						Loading full Google Fonts catalog...
					</div>
				)}
				{activeTab === "all" && status === "error" && (
					<div className="flex items-center justify-between border-b bg-destructive/5 px-4 py-1.5 text-xs text-muted-foreground">
						<span>Using bundled & system fonts (catalog failed to load).</span>
						<Button
							variant="ghost"
							size="sm"
							className="h-6 px-2 text-xs"
							onClick={handleRetry}
						>
							Retry
						</Button>
					</div>
				)}

				{filteredFonts.length === 0 ? (
					<div className="py-10 text-center text-sm text-muted-foreground">
						No fonts match "{search}".
					</div>
				) : (
					<List
						rowCount={filteredFonts.length}
						rowHeight={ROW_HEIGHT}
						overscanCount={OVERSCAN}
						rowComponent={FontRow}
						rowProps={{
							atlas,
							filteredFonts,
							selectedFont: defaultValue,
							hoveredFont,
							onFontHover: handleHover,
							onFontSelect: handleSelect,
						}}
						style={{ height: listHeight, width: "100%" }}
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}

function FontSpritePreview({ entry }: { entry: FontAtlasEntry }) {
	return (
		<div
			className="shrink-0 overflow-hidden"
			style={{
				width: entry.w,
				height: ROW_HEIGHT,
				backgroundColor: "currentColor",
				WebkitMaskImage: `url(/fonts/font-chunk-${entry.ch}.avif)`,
				WebkitMaskPosition: `-${entry.x}px -${entry.y}px`,
				WebkitMaskRepeat: "no-repeat",
				maskImage: `url(/fonts/font-chunk-${entry.ch}.avif)`,
				maskPosition: `-${entry.x}px -${entry.y}px`,
				maskRepeat: "no-repeat",
				transform: `scale(${PREVIEW_SCALE})`,
				transformOrigin: "left center",
			}}
		/>
	);
}

type FontRowProps = {
	atlas: FontAtlas | null;
	filteredFonts: string[];
	selectedFont: string | undefined;
	hoveredFont: string | null;
	onFontHover: (params: { family: string }) => void;
	onFontSelect: (params: { family: string }) => void;
};

function FontRow({
	index,
	style,
	atlas,
	filteredFonts,
	selectedFont,
	hoveredFont,
	onFontHover,
	onFontSelect,
}: RowComponentProps<FontRowProps>) {
	const fontName = filteredFonts[index];
	const isSystemFont = SYSTEM_FONTS.has(fontName);
	const isCaptionFont = CAPTION_FONT_SET.has(fontName);
	const entry = !isSystemFont ? atlas?.fonts[fontName] : undefined;
	const isSelected = fontName === selectedFont;
	const isHovered = fontName === hoveredFont;

	return (
		<button
			type="button"
			style={style as CSSProperties}
			className={cn(
				"flex w-full cursor-pointer items-center justify-between gap-3 px-4 text-left outline-hidden hover:bg-popover-hover transition-colors",
				isHovered && "bg-popover-hover/70",
				isSelected && "bg-primary/15",
			)}
			onMouseEnter={() => onFontHover({ family: fontName })}
			onFocus={() => onFontHover({ family: fontName })}
			onClick={() => onFontSelect({ family: fontName })}
			aria-label={fontName}
		>
			<div className="flex min-w-0 flex-1 items-center overflow-hidden">
				{entry && !isCaptionFont ? (
					<FontSpritePreview entry={entry} />
				) : (
					<span
						className="truncate text-base text-foreground"
						style={{ fontFamily: `"${fontName}", sans-serif` }}
					>
						{fontName}
					</span>
				)}
			</div>

			<div className="flex shrink-0 items-center gap-2">
				{isCaptionFont && (
					<span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
						Caption
					</span>
				)}
				{isSystemFont && (
					<span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
						System
					</span>
				)}
				{entry && !isCaptionFont && (
					<span className="max-w-32 truncate text-[11px] text-muted-foreground">
						{fontName}
					</span>
				)}
				{isSelected && <Check className="size-3.5 text-primary" />}
			</div>
		</button>
	);
}
