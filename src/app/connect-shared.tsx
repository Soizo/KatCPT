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
 *  and plain non-interactive text while checking or missing (with an Install
 *  action only when missing). */
export function CliStatusRow({
  status,
  missing,
  checking = false,
  installLabel,
  installUrl,
}: {
  status: string;
  missing: boolean;
  checking?: boolean;
  installLabel: string;
  installUrl: string;
}) {
  return (
    <div
      className="flex items-center justify-between gap-3 px-1 text-xs"
      data-slot="aui_connect-cli-status"
    >
      <CopyTextButton
        text={status}
        disabled={missing || checking}
        className="text-muted-foreground/70 -ml-1.5 min-w-0"
        dataSlot="aui_connect-cli-version"
      />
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
