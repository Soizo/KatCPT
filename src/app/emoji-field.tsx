/** Twemoji for native fields: the real textarea/input stays the only input
 *  source — selection, IME, undo, the slash caret, paste routing and form
 *  semantics are all native — while its text paints transparent and a mirror
 *  behind it renders the same text with emoji as bundled Twemoji images.
 *  WebKit's -webkit-text-fill-color hides the platform color emoji too, so
 *  nothing shows through. Each image is sized to the platform glyph's
 *  measured advance and ink box, so the mirror never drifts off the caret.
 *  Only Twemoji mode overlays; system and custom-font modes render the
 *  control untouched. Code fields, masked keys and the raw XML editor never
 *  wrap: code stays characters. */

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

/** The transparent fill keeps the caret its own color (caret-color follows
 *  `color`, not the fill) and the placeholder visible. WebKit ignores
 *  -webkit-text-fill-color on ::selection, so the inverted selection cannot
 *  be painted by the control: its selection background stays a hairline
 *  (overrides.css) and the mirror paints the inverted highlight itself from
 *  the control's selection range. The control's own background would dim the
 *  mirror, so it moves to the wrapper (metrics effect). */
const overlayClass = cn(
  "[&_textarea]:[-webkit-text-fill-color:transparent]",
  "[&_input]:[-webkit-text-fill-color:transparent]",
  "[&_textarea::placeholder]:[-webkit-text-fill-color:var(--color-muted-foreground)]",
  "[&_input::placeholder]:[-webkit-text-fill-color:var(--color-muted-foreground)]",
  // Both layers must wrap identically, or the mirror drifts off the caret on
  // long words (the react-simple-code-editor discipline).
  "[&_textarea]:whitespace-pre-wrap [&_textarea]:break-words",
  "[&_textarea]:bg-transparent! [&_input]:bg-transparent!",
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
  const composingRef = useRef(false);
  // During IME composition the mirror reads the control's live value (the
  // React value can lag a frame), so composing text stays visible inline
  // without ever painting the control opaquely — committed emoji never flash
  // their platform form mid-composition.
  const [composed, setComposed] = useState<string | null>(null);
  // The mirror paints the inverted selection itself: WebKit ignores
  // text-fill-color on ::selection, so the control cannot show selected text
  // through its transparent fill.
  const [selection, setSelection] = useState<{
    start: number;
    end: number;
  } | null>(null);
  const [measureFont, setMeasureFont] = useState<{
    font: string;
    size: number;
  } | null>(null);

  const controlOf = () =>
    rootRef.current?.querySelector<HTMLTextAreaElement | HTMLInputElement>(
      "textarea, input",
    ) ?? null;

  const readSelection = () => {
    const control = controlOf();
    if (!control) return;
    const start = control.selectionStart ?? 0;
    const end = control.selectionEnd ?? 0;
    setSelection((previous) => {
      if (start >= end) return previous === null ? previous : null;
      return previous?.start === start && previous?.end === end
        ? previous
        : { start, end };
    });
  };

  /** Copy the control's metrics onto the mirror and its surface onto the
   *  wrapper: cheap, and it tracks auto-grow, font and theme changes. */
  const applyMetrics = () => {
    const root = rootRef.current;
    const control = controlOf();
    const mirror = mirrorRef.current;
    if (!root || !control || !mirror) return;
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
    root.style.backgroundColor = computed.backgroundColor;
    root.style.borderRadius = computed.borderRadius;
    const next = { font: computed.font, size: parseFloat(computed.fontSize) };
    setMeasureFont((previous) =>
      previous?.font === next.font && previous.size === next.size
        ? previous
        : next,
    );
  };

  // Every render: value changes track auto-grow and padding without listener
  // churn; leaving the mode restores the control's own surface.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!overlay) {
      if (root) {
        root.style.backgroundColor = "";
        root.style.borderRadius = "";
      }
      return;
    }
    applyMetrics();
    readSelection();
  });

  // Scroll stays in sync imperatively. Theme and font changes alter the
  // computed metrics without a React render, so watch the root's attributes.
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
      composingRef.current = true;
      setComposed(control.value);
    };
    const onInput = () => {
      // After composition ends, the same input event batches the composer's
      // value update with this release, so the mirror never flickers.
      setComposed(composingRef.current ? control.value : null);
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
      setComposed(control.value);
    };
    control.addEventListener("scroll", syncScroll);
    control.addEventListener("compositionstart", onCompositionStart);
    control.addEventListener("compositionend", onCompositionEnd);
    control.addEventListener("input", onInput);
    // Selection changes without a React render: mouse drags and shift-arrows.
    control.addEventListener("select", readSelection);
    control.addEventListener("keyup", readSelection);
    control.addEventListener("mouseup", readSelection);
    const observer = new MutationObserver(applyMetrics);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-emoji-mode"],
    });
    return () => {
      control.removeEventListener("scroll", syncScroll);
      control.removeEventListener("compositionstart", onCompositionStart);
      control.removeEventListener("compositionend", onCompositionEnd);
      control.removeEventListener("input", onInput);
      control.removeEventListener("select", readSelection);
      control.removeEventListener("keyup", readSelection);
      control.removeEventListener("mouseup", readSelection);
      observer.disconnect();
      composingRef.current = false;
      setComposed(null);
      setSelection(null);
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

  const text = composed ?? value;
  const parts = overlay ? splitEmoji(text) : [];
  const sel =
    selection && selection.start < selection.end
      ? {
          start: Math.min(selection.start, text.length),
          end: Math.min(selection.end, text.length),
        }
      : null;
  const active = sel && sel.start < sel.end ? sel : null;

  /** The parts overlapping [from, to), keyed by offset. Emoji stay atomic:
   *  a boundary inside a sequence selects the whole image, and the image
   *  belongs to the segment holding its start, so it never renders twice. */
  const segment = (from: number, to: number): ReactNode[] => {
    const out: ReactNode[] = [];
    let offset = 0;
    for (const part of parts) {
      const start = offset;
      const end = offset + part.text.length;
      offset = end;
      if (part.emoji) {
        if (start >= from && start < to)
          out.push(
            <EmojiImage
              key={start}
              char={part.text}
              style={glyphStyle(part.text)}
            />,
          );
        continue;
      }
      if (end <= from || start >= to) continue;
      out.push(
        <Fragment key={start}>
          {part.text.slice(
            Math.max(start, from) - start,
            Math.min(end, to) - start,
          )}
        </Fragment>,
      );
    }
    return out;
  };

  const content = (
    <>
      {active ? (
        <>
          {segment(0, active.start)}
          <span className="aui-emoji-selection">
            {segment(active.start, active.end)}
          </span>
          {segment(active.end, text.length)}
        </>
      ) : (
        segment(0, text.length)
      )}
      {/* A trailing newline keeps an empty last line, like the textarea. */}
      {text.endsWith("\n") && <br />}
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
