import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { field } from "@/components/assistant-ui/elements/surfaces";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { openExternal } from "./external-link";

export function ReadOnlyPill() {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        field,
        "text-muted-foreground rounded-full px-2.5 py-1 text-xs",
      )}
    >
      {t("connect.readOnly")}
    </span>
  );
}

/** Quiet footer for a connector's CLI dependency: a subordinate status line
 *  when healthy, and a visible Install action only when missing. */
export function CliStatusRow({
  label,
  status,
  missing,
  installLabel,
  installUrl,
}: {
  label: string;
  status: string;
  missing: boolean;
  installLabel: string;
  installUrl: string;
}) {
  return (
    <div
      className="flex items-center justify-between gap-3 px-1 text-xs text-muted-foreground"
      data-slot="aui_connect-cli-status"
    >
      <span className="min-w-0 truncate" title={`${label} · ${status}`}>
        {label} · {status}
      </span>
      {missing && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={() => openExternal(installUrl)}
        >
          {installLabel}
        </Button>
      )}
    </div>
  );
}

/** Account-level `enabled` switch with its own explicit label, kept apart from
 *  connection status text so users never confuse the two meanings. */
export function EnabledSwitch({
  checked,
  onCheckedChange,
  dataSlot,
}: {
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  dataSlot: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1.5" data-slot={`${dataSlot}-group`}>
      <span className="text-muted-foreground text-xs">
        {t("connect.enabled")}
      </span>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-label={t("connect.enabled")}
        data-slot={dataSlot}
      />
    </div>
  );
}

export function DisconnectConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onOpenChange(false);
              onConfirm();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
