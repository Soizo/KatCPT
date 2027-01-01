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
import { CopyTextButton } from "./copy-text-button";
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

/** Quiet footer for a connector's CLI dependency: just the binary status
 *  string (e.g. `gwscli 1.0.24…`) as a faint click-to-copy value when healthy,
 *  and plain muted text plus an Install action when missing. */
export function CliStatusRow({
  status,
  missing,
  installLabel,
  installUrl,
}: {
  status: string;
  missing: boolean;
  installLabel: string;
  installUrl: string;
}) {
  return (
    <div
      className="flex items-center justify-between gap-3 px-1 text-xs"
      data-slot="aui_connect-cli-status"
    >
      {missing ? (
        <span className="text-muted-foreground/70 min-w-0 truncate">
          {status}
        </span>
      ) : (
        <CopyTextButton
          text={status}
          className="text-muted-foreground/70 -ml-1.5 min-w-0 hover:text-foreground"
          dataSlot="aui_connect-cli-version"
        />
      )}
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
