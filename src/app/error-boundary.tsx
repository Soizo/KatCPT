import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import i18n from "./i18n";
import { logDetailedError } from "./error-log";

/** Last-resort fallback: a crash shows a message and a way out instead of
 * a blank window. Shared by the render boundary and the bootstrap catch. */
export function ErrorFallback({ description }: { description: string }) {
  return (
    <div
      data-slot="aui_app-error"
      className="flex h-dvh flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <p className="text-sm font-medium">{i18n.t("error.title")}</p>
      <p className="text-xs text-muted-foreground">{description}</p>
      <Button variant="outline" size="sm" onClick={() => location.reload()}>
        {i18n.t("error.reload")}
      </Button>
    </div>
  );
}

/** React error boundaries must be classes; everything else stays functional. */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    // The component stack names the crashing/looping component even in a
    // production build, where the error message itself may be minified.
    logDetailedError("render crashed", error, {
      componentStack: info.componentStack ?? undefined,
    });
  }

  render() {
    if (this.state.failed)
      return <ErrorFallback description={i18n.t("error.render")} />;
    return this.props.children;
  }
}
