"use client";

import type { SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { type FC, useEffect, useState } from "react";

/** Mermaid is heavy (~2 MB); load it once, lazily, in its own chunk. */
let mermaidPromise: Promise<typeof import("mermaid").default> | null = null;
const loadMermaid = () => {
  mermaidPromise ??= import("mermaid").then((m) => m.default);
  return mermaidPromise;
};

let renderSeq = 0;

/** The shell toggles `.dark` on <html>; follow it so a diagram re-renders
 * when the theme changes instead of keeping the colors it was born with. */
const useIsDark = () => {
  const [dark, setDark] = useState(() =>
    document.documentElement.classList.contains("dark"),
  );
  useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() =>
      setDark(root.classList.contains("dark")),
    );
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
};

/** Renders ```mermaid fences as diagrams. While the fence is still streaming
 * (or the syntax is invalid) it falls back to the regular code block, so a
 * half-written diagram never flashes an error. */
export const MermaidDiagram: FC<SyntaxHighlighterProps> = ({
  code,
  language,
  components: { Pre, Code },
}) => {
  const [svg, setSvg] = useState<string | null>(null);
  const [id] = useState(() => `aui-mermaid-${++renderSeq}`);
  const dark = useIsDark();

  useEffect(() => {
    let cancelled = false;
    // Debounce: streaming updates `code` on every token; only render once it
    // settles, and skip intermediate states that cannot parse yet.
    const timer = setTimeout(async () => {
      try {
        const mermaid = await loadMermaid();
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: dark ? "dark" : "neutral",
          fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif",
        });
        const { svg } = await mermaid.render(id, code);
        if (!cancelled) setSvg(svg);
      } catch {
        // Mermaid leaves an orphaned error node behind on failure.
        document.getElementById(`d${id}`)?.remove();
        if (!cancelled) setSvg(null);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, id, dark]);

  if (!svg) {
    return (
      <Pre>
        <Code className={`language-${language}`}>{code}</Code>
      </Pre>
    );
  }

  return (
    <div
      data-slot="aui-mermaid"
      className="aui-mermaid border-border/50 bg-muted/30 overflow-x-auto rounded-t-none rounded-b-xl border border-t-0 p-3.5 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
      // Mermaid's own output; securityLevel "strict" sanitizes labels/links.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
};
