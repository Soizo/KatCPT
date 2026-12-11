/** Twemoji for native fields: the real textarea/input stays the only input
 *  source — selection, IME, undo, the slash caret, paste routing and form
 *  semantics are all native — while its text paints transparent and a mirror
 *  behind it renders the same text with emoji as bundled Twemoji images.
 *  Each image is sized to the platform glyph's measured advance and ink box,
 *  so the mirror never drifts off the caret. Only Twemoji mode overlays;
 *  system and custom-font modes render the control untouched. Code fields,
 *  masked keys and the raw XML editor never wrap: code stays characters. */

import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type FC,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { splitEmoji } from "./emoji";
import { getEmojiMode, subscribeEmojiMode } from "./emoji-mode";
import { EmojiImage } from "./emoji-image";
import { readPrefs, subscribeUserData } from "./user-data";

type GlyphBox = { width: number; height: number; descent: number };

const glyphCache = new Map<string, GlyphBox>();
let measureCanvas: CanvasRenderingContext2D | null | undefined;

/** The platform glyph's advance and ink box in the field's own font, so the
 *  image occupies exactly the room the native character would. */
const measureGlyph = (
  char: string,
  font: string,
  fontSize: number,
): GlyphBox => {
  const key = `${font}|${char}`;
  const cached = glyphCache.get(key);
  if (cached) return cached;
  if (measureCanvas === undefined)
    measureCanvas = document.createElement("canvas").getContext("2d");
  let box: GlyphBox = {
    width: fontSize,
    height: fontSize,
    descent: fontSize * 0.15,
  };
  if (measureCanvas) {
    measureCanvas.font = font;
    const metrics = measureCanvas.measureText(char);
    const ascent = metrics.actualBoundingBoxAscent;
    const descent = metrics.actualBoundingBoxDescent;
    box = {
      width: metrics.width || fontSize,
      height: ascent + descent || fontSize,
      descent: descent || fontSize * 0.15,
    };
  }
  if (glyphCache.size > 5000) glyphCache.clear();
  glyphCache.set(key, box);
  return box;
};

/** The transparent-fill classes keep the caret its own color (caret-color
 *  follows `color`, not the fill) and the placeholder visible. */
const overlayClass = cn(
  "[&_textarea]:[-webkit-text-fill-color:transparent]",
  "[&_input]:[-webkit-text-fill-color:transparent]",
  "[&_textarea::placeholder]:[-webkit-text-fill-color:var(--color-muted-foreground)]",
  "[&_input::placeholder]:[-webkit-text-fill-color:var(--color-muted-foreground)]",
  "[&_textarea]:relative [&_input]:relative",
);

export const EmojiField: FC<{
  value: string;
  children: ReactNode;
  className?: string;
  "data-slot"?: string;
}> = ({ value, children, className, "data-slot": dataSlot }) => {
  const mode = useSyncExternalStore(subscribeEmojiMode, getEmojiMode);
  // Font prefs change the field's metrics without a value change.
  useSyncExternalStore(subscribeUserData, readPrefs);
  const overlay = mode === "twemoji";
  const rootRef = useRef<HTMLDivElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [measureFont, setMeasureFont] = useState<{
    font: string;
    size: number;
  } | null>(null);

  const controlOf = () =>
    rootRef.current?.querySelector<HTMLTextAreaElement | HTMLInputElement>(
      "textarea, input",
    ) ?? null;

  // Copy the control's metrics onto the mirror every render: cheap, and it
  // tracks auto-grow, font changes and padding without listener churn.
  useLayoutEffect(() => {
    if (!overlay) return;
    const control = controlOf();
    const mirror = mirrorRef.current;
    if (!control || !mirror) return;
    const computed = getComputedStyle(control);
    const single = control.tagName === "INPUT";
    mirror.style.font = computed.font;
    mirror.style.lineHeight = computed.lineHeight;
    mirror.style.letterSpacing = computed.letterSpacing;
    const pad = (side: "Top" | "Right" | "Bottom" | "Left") =>
      `${
        parseFloat(computed[`padding${side}`]) +
        parseFloat(computed[`border${side}Width`])
      }px`;
    mirror.style.paddingTop = pad("Top");
    mirror.style.paddingRight = pad("Right");
    mirror.style.paddingBottom = pad("Bottom");
    mirror.style.paddingLeft = pad("Left");
    mirror.style.whiteSpace = single ? "pre" : "pre-wrap";
    mirror.style.display = single ? "flex" : "block";
    mirror.style.alignItems = single ? "center" : "";
    const next = { font: computed.font, size: parseFloat(computed.fontSize) };
    setMeasureFont((previous) =>
      previous?.font === next.font && previous.size === next.size
        ? previous
        : next,
    );
  });

  // Scroll and IME composition stay in sync imperatively: during composition
  // the control paints opaquely and the mirror steps out, so composing text
  // is never doubled or hidden.
  useLayoutEffect(() => {
    if (!overlay) return;
    const control = controlOf();
    const mirror = mirrorRef.current;
    if (!control || !mirror) return;
    const syncScroll = () => {
      mirror.scrollTop = control.scrollTop;
      mirror.scrollLeft = control.scrollLeft;
    };
    const onCompositionStart = () => {
      control.style.webkitTextFillColor = "var(--color-foreground)";
      mirror.style.visibility = "hidden";
    };
    const onCompositionEnd = () => {
      control.style.webkitTextFillColor = "";
      mirror.style.visibility = "";
    };
    control.addEventListener("scroll", syncScroll);
    control.addEventListener("compositionstart", onCompositionStart);
    control.addEventListener("compositionend", onCompositionEnd);
    return () => {
      control.removeEventListener("scroll", syncScroll);
      control.removeEventListener("compositionstart", onCompositionStart);
      control.removeEventListener("compositionend", onCompositionEnd);
      control.style.webkitTextFillColor = "";
      mirror.style.visibility = "";
    };
  }, [overlay]);

  const glyphStyle = (char: string): CSSProperties => {
    if (!measureFont) return {};
    const box = measureGlyph(char, measureFont.font, measureFont.size);
    return {
      display: "inline-block",
      width: `${box.width}px`,
      height: `${box.height}px`,
      verticalAlign: `${-box.descent}px`,
    };
  };

  const parts = overlay ? splitEmoji(value) : [];
  const content = (
    <>
      {parts.map((part, index) =>
        part.emoji ? (
          <EmojiImage
            key={index}
            char={part.text}
            style={glyphStyle(part.text)}
          />
        ) : (
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
      {/* A trailing newline keeps an empty last line, like the textarea. */}
      {value.endsWith("\n") && <br />}
    </>
  );

  return (
    <div
      ref={rootRef}
      className={cn("relative", overlay && overlayClass, className)}
      data-slot={dataSlot ?? "aui_emoji-field"}
    >
      {overlay && (
        <div
          ref={mirrorRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 overflow-hidden break-words"
        >
          {content}
        </div>
      )}
      {children}
    </div>
  );
};
