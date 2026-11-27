import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";

export type Prefs = {
  /** Open the chat with the thread list hidden. */
  sidebarCollapsed: boolean;
};

function Row({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-slot="aui_settings-row"
      className="flex items-center justify-between gap-4 py-3"
    >
      <div className="min-w-0">
        <p className="text-[13px]">{title}</p>
        {detail && <p className="text-muted-foreground text-xs">{detail}</p>}
      </div>
      {children}
    </div>
  );
}

function Section({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section data-slot="aui_settings-section" className="flex flex-col gap-1">
      <h2 className={cn(mono, "text-muted-foreground")}>{label}</h2>
      <div className="divide-border/60 divide-y">{children}</div>
    </section>
  );
}

/** Standalone settings view: minimal rows on the shared theme tokens. */
export function SettingsPage({
  prefs,
  onPrefsChange,
  onBack,
}: {
  prefs: Prefs;
  onPrefsChange: (prefs: Prefs) => void;
  onBack: () => void;
}) {
  return (
    <div
      data-slot="aui_settings-page"
      className="bg-background text-foreground h-dvh overflow-y-auto"
    >
      <header
        data-slot="aui_settings-header"
        className="flex items-center gap-2 px-2 pt-2"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onBack}
          aria-label="Back to chat"
          data-slot="aui_settings-back"
          className="text-muted-foreground"
        >
          <ArrowLeft />
        </Button>
        <span className="text-sm font-medium">Settings</span>
      </header>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-8 px-6 py-8">
        <Section label="appearance">
          <Row
            title="Theme"
            detail="Follows your system light / dark setting."
          />
        </Section>
        <Section label="sidebar">
          <Row
            title="Start collapsed"
            detail="Open the chat with the thread list hidden."
          >
            <Switch
              checked={prefs.sidebarCollapsed}
              onCheckedChange={(value) =>
                onPrefsChange({ ...prefs, sidebarCollapsed: value })
              }
              aria-label="Start collapsed"
              data-slot="aui_settings-switch"
            />
          </Row>
        </Section>
        <Section label="about">
          <Row
            title="KatCPT"
            detail="Local demo runtime — no model connected."
          />
        </Section>
      </div>
    </div>
  );
}
