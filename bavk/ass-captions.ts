/**
 * ASS (SubStation Alpha) subtitle generator for server-side FFmpeg burn-in fallback.
 *
 * NOTE ON ASS LIMITATIONS (vs simplecut's Canvas/WebCodecs renderer):
 * - ASS natively supports: fonts, sizes, BGR colours, outline width, drop shadow,
 *   alignment, margins, fades (\fad), pop scaling (\t(\fscx...\fscy)), and karaoke sweeps (\kf).
 * - ASS does NOT natively support: rounded background pill boxes (`backgroundBox.cornerRadius > 0`),
 *   complex multi-keyframe kinetic bounce curves, or per-word rounded highlight badges.
 *   For those, simplecut's CanvasRenderer + SceneExporter (WebCodecs) renders them identically
 *   in both live preview and final export.
 */

export interface AssWord {
  text: string;
  start: number;
  end: number;
}

export interface AssChunk {
  startTime: number;
  endTime: number;
  words: AssWord[];
  text: string;
}

export interface AssCaptionStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  uppercase: boolean;
  textColor: string;
  highlightColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadow: { enabled: boolean; blur: number; offsetX: number; offsetY: number };
  backgroundBox: { enabled: boolean; color: string; cornerRadius: number };
  highlightMode: "none" | "active-word" | "karaoke-sweep";
  animation: "none" | "fade" | "pop" | "bounce" | "slide-up";
  position: { x: number; y: number };
  alignment: "left" | "center" | "right";
}

/**
 * Converts CSS `#RRGGBB`, `#RRGGBBAA`, or `rgba(r,g,b,a)` to ASS `&HAABBGGRR` (BGR order).
 * In ASS, alpha `00` is opaque and `FF` is transparent.
 */
export function cssColorToAssBgr(color: string, fallback = "&H00FFFFFF"): string {
  const trimmed = (color || "").trim();
  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 6) {
      const rr = hex.slice(0, 2).toUpperCase();
      const gg = hex.slice(2, 4).toUpperCase();
      const bb = hex.slice(4, 6).toUpperCase();
      return `&H00${bb}${gg}${rr}`;
    }
    if (hex.length === 8) {
      const rr = hex.slice(0, 2).toUpperCase();
      const gg = hex.slice(2, 4).toUpperCase();
      const bb = hex.slice(4, 6).toUpperCase();
      const alphaNum = 255 - Number.parseInt(hex.slice(6, 8), 16);
      const aa = Math.max(0, Math.min(255, alphaNum))
        .toString(16)
        .padStart(2, "0")
        .toUpperCase();
      return `&H${aa}${bb}${gg}${rr}`;
    }
  }
  const rgbaMatch = trimmed.match(
    /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i
  );
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]).toString(16).padStart(2, "0").toUpperCase();
    const g = Number(rgbaMatch[2]).toString(16).padStart(2, "0").toUpperCase();
    const b = Number(rgbaMatch[3]).toString(16).padStart(2, "0").toUpperCase();
    const aFloat = rgbaMatch[4] !== undefined ? Number(rgbaMatch[4]) : 1;
    const assAlpha = Math.round((1 - Math.max(0, Math.min(1, aFloat))) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
    return `&H${assAlpha}${b}${g}${r}`;
  }
  return fallback;
}

function formatAssTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

export function generateAssDocument({
  chunks,
  style,
  playResX = 1080,
  playResY = 1920,
}: {
  chunks: AssChunk[];
  style: AssCaptionStyle;
  playResX?: number;
  playResY?: number;
}): { ass: string; unsupportedEffects: string[] } {
  const unsupportedEffects: string[] = [];
  if (style.backgroundBox.enabled && style.backgroundBox.cornerRadius > 0) {
    unsupportedEffects.push(
      "Rounded background box corners are rendered as square BorderStyle=3 boxes in ASS; use WebCodecs client export for exact rounded boxes."
    );
  }
  if (style.animation === "bounce") {
    unsupportedEffects.push(
      "Spring bounce animation is approximated with pop scaling in ASS; use WebCodecs client export for exact bounce."
    );
  }

  const fontSizePx = Math.round((style.fontSize / 100) * playResY);
  const outlinePx = Math.round((style.outlineWidth / 100) * fontSizePx * 0.6);
  const primaryColor = cssColorToAssBgr(style.textColor, "&H00FFFFFF");
  const secondaryColor = cssColorToAssBgr(style.highlightColor, "&H0000FFFF");
  const outlineColor = cssColorToAssBgr(style.outlineColor, "&H00000000");
  const backColor = style.backgroundBox.enabled
    ? cssColorToAssBgr(style.backgroundBox.color, "&H80000000")
    : "&H80000000";
  const borderStyle = style.backgroundBox.enabled ? 3 : 1;
  const shadowPx = style.shadow.enabled ? Math.max(1, Math.round(style.shadow.offsetY)) : 0;
  const boldFlag = style.fontWeight >= 700 ? -1 : 0;

  const alignNum =
    style.alignment === "left" ? 1 : style.alignment === "right" ? 3 : 2;
  const posX = Math.round(style.position.x * playResX);
  const posY = Math.round(style.position.y * playResY);

  const lines: string[] = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${style.fontFamily},${fontSizePx},${primaryColor},${secondaryColor},${outlineColor},${backColor},${boldFlag},0,0,0,100,100,0,0,${borderStyle},${outlinePx},${shadowPx},${alignNum},40,40,40,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  for (const chunk of chunks) {
    const start = formatAssTimestamp(chunk.startTime);
    const end = formatAssTimestamp(chunk.endTime);

    let animTag = `\\pos(${posX},${posY})`;
    if (style.animation === "fade") animTag += "\\fad(120,80)";
    if (style.animation === "pop" || style.animation === "bounce") {
      animTag += "\\fscx80\\fscy80\\t(0,110,\\fscx108\\fscy108)\\t(110,190,\\fscx100\\fscy100)";
    }
    if (style.animation === "slide-up") {
      animTag += `\\move(${posX},${posY + 24},${posX},${posY},0,150)`;
    }

    let body = "";
    if (style.highlightMode === "karaoke-sweep" && chunk.words.length > 0) {
      body = chunk.words
        .map((w) => {
          const cs = Math.max(1, Math.round((w.end - w.start) * 100));
          const txt = style.uppercase ? w.text.toUpperCase() : w.text;
          return `{\\kf${cs}}${txt}`;
        })
        .join(" ");
    } else if (style.highlightMode === "active-word" && chunk.words.length > 0) {
      // Emit word-timed active highlight dialogues
      for (let wi = 0; wi < chunk.words.length; wi++) {
        const activeWord = chunk.words[wi]!;
        const wStart = formatAssTimestamp(activeWord.start);
        const wEnd = formatAssTimestamp(
          wi === chunk.words.length - 1
            ? chunk.endTime
            : Math.max(activeWord.end, chunk.words[wi + 1]!.start)
        );
        const textWithHighlight = chunk.words
          .map((w, idx) => {
            const wordText = style.uppercase ? w.text.toUpperCase() : w.text;
            return idx === wi
              ? `{\\c${secondaryColor}}${wordText}{\\c${primaryColor}}`
              : wordText;
          })
          .join(" ");
        lines.push(
          `Dialogue: 0,${wStart},${wEnd},Default,,0,0,0,,{${animTag}}${textWithHighlight}`
        );
      }
      continue;
    } else {
      body = style.uppercase ? chunk.text.toUpperCase() : chunk.text;
    }

    lines.push(`Dialogue: 0,${start},${end},Default,,0,0,0,,{${animTag}}${body}`);
  }

  return { ass: lines.join("\n"), unsupportedEffects };
}
