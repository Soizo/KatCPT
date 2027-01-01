/** Compact icon-menu entry for copying a stored credential to another live
 * Profile without removing it from this one. Rendered inside an existing
 * credential InputGroup addon (`inInputGroup`) or action row; hidden entirely
 * when there is no saved source secret or no other Profile. `AlertDialog` is
 * used only to confirm replacing a target key (or changing a TTS endpoint). */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { Check, SquareArrowUpRightExit } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroupButton } from "@/components/ui/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { errorMessage } from "./error-message";
import {
  executeCredentialGift,
  inspectCredentialGift,
  credentialGiftSourceRef,
  type CredentialGiftPlan,
  type CredentialGiftSource,
} from "./credential-gift";
import {
  hasProviderKey,
  listProfiles,
  readUserData,
  subscribeUserData,
} from "./user-data";

type TargetHint = "new" | "replace" | "incompatible";

type PendingGift = {
  targetProfileId: string;
  plan: CredentialGiftPlan;
};

export function GiftCredentialMenu({
  source,
  refreshKey,
  dataSlot,
  inInputGroup = false,
  onError,
}: {
  source: CredentialGiftSource;
  /** Parent's masked hint or status token; re-checks source key after saves. */
  refreshKey?: unknown;
  dataSlot: string;
  /** Render as `InputGroupButton` inside a key InputGroup addon. */
  inInputGroup?: boolean;
  /** Route action errors to the parent section's existing error line. */
  onError?: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const profiles = useSyncExternalStore(subscribeUserData, listProfiles);
  const targets = useMemo(
    () => profiles.filter((p) => p.id !== source.sourceProfileId),
    [profiles, source.sourceProfileId],
  );

  let sourceRef: string | null = null;
  try {
    sourceRef = credentialGiftSourceRef(readUserData(), source);
  } catch {
    sourceRef = null;
  }

  const [sourceKeyState, setSourceKeyState] = useState<{
    ref: string | null;
    ok: boolean;
  }>({ ref: null, ok: false });
  const hasSourceKey =
    sourceRef !== null && sourceKeyState.ref === sourceRef && sourceKeyState.ok;
  useEffect(() => {
    let active = true;
    if (!sourceRef) return;
    const ref = sourceRef;
    void hasProviderKey(ref)
      .then((ok) => {
        if (active) setSourceKeyState({ ref, ok });
      })
      .catch(() => {
        if (active) setSourceKeyState({ ref, ok: false });
      });
    return () => {
      active = false;
    };
  }, [sourceRef, refreshKey]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [previews, setPreviews] = useState<Record<string, TargetHint>>({});
  const previewSeq = useRef(0);

  const [busy, setBusy] = useState(false);
  const [doneTarget, setDoneTarget] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string>();
  const [pending, setPending] = useState<PendingGift | null>(null);
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (doneTimer.current !== null) clearTimeout(doneTimer.current);
      previewSeq.current += 1;
    },
    [],
  );

  const markDone = (targetName: string) => {
    setDoneTarget(targetName);
    if (doneTimer.current !== null) clearTimeout(doneTimer.current);
    doneTimer.current = setTimeout(() => setDoneTarget(null), 2000);
  };

  const handleMenuOpenChange = (open: boolean) => {
    setMenuOpen(open);
    if (open) setTooltipOpen(false);
    const seq = ++previewSeq.current;
    if (!open) return;
    setPreviews({});
    void Promise.all(
      targets.map(async (profile): Promise<[string, TargetHint]> => {
        try {
          const plan = await inspectCredentialGift({
            ...source,
            targetProfileId: profile.id,
          });
          return [
            profile.id,
            plan.confirmReasons.length > 0 ? "replace" : "new",
          ];
        } catch {
          return [profile.id, "incompatible"];
        }
      }),
    ).then((entries) => {
      if (previewSeq.current !== seq) return;
      setPreviews(Object.fromEntries(entries));
    });
  };

  const startGift = async (targetProfileId: string) => {
    if (busy || !hasSourceKey) return;
    const target = targets.find((p) => p.id === targetProfileId);
    setBusy(true);
    onError?.(null);
    setConfirmError(undefined);
    try {
      const spec = { ...source, targetProfileId };
      const plan = await inspectCredentialGift(spec);
      if (plan.confirmReasons.length > 0) {
        setPending({ targetProfileId, plan });
      } else {
        await executeCredentialGift(spec, { confirmOverwrite: false });
        markDone(target?.name ?? plan.targetName);
      }
    } catch (cause) {
      onError?.(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const confirmGift = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setConfirmError(undefined);
    try {
      await executeCredentialGift(
        { ...source, targetProfileId: pending.targetProfileId },
        { confirmOverwrite: true },
      );
      const targetName = pending.plan.targetName;
      setPending(null);
      markDone(targetName);
    } catch (cause) {
      setConfirmError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const dialogBody = pending
    ? [
        ...(pending.plan.confirmReasons.includes("targetKey")
          ? [
              t("credentialGift.confirmKeyBody", {
                item: pending.plan.itemName,
                target: pending.plan.targetName,
              }),
            ]
          : []),
        ...(pending.plan.confirmReasons.includes("ttsEndpoint")
          ? [
              t("credentialGift.confirmTtsBody", {
                target: pending.plan.targetName,
              }),
            ]
          : []),
      ].join(" ")
    : "";
  const replacesKey =
    pending?.plan.confirmReasons.includes("targetKey") ?? false;
  const triggerLabel =
    doneTarget !== null
      ? t("credentialGift.copiedStatus", { target: doneTarget })
      : t("credentialGift.copyToProfile");

  const triggerButton = inInputGroup ? (
    <InputGroupButton
      size="icon-xs"
      variant="ghost"
      type="button"
      disabled={busy}
      aria-label={triggerLabel}
      className={cn(
        "text-muted-foreground",
        doneTarget !== null && "text-foreground",
      )}
      data-slot={dataSlot}
    >
      {doneTarget !== null ? <Check /> : <SquareArrowUpRightExit />}
    </InputGroupButton>
  ) : (
    <Button
      variant="ghost"
      size="icon-sm"
      type="button"
      disabled={busy}
      aria-label={triggerLabel}
      className={cn(
        "text-muted-foreground",
        doneTarget !== null && "text-foreground",
      )}
      data-slot={dataSlot}
    >
      {doneTarget !== null ? <Check /> : <SquareArrowUpRightExit />}
    </Button>
  );

  const canOffer = hasSourceKey && targets.length > 0;

  return (
    <>
      {canOffer && (
        <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
          <TooltipProvider>
            <Tooltip
              open={tooltipOpen && !menuOpen}
              onOpenChange={setTooltipOpen}
            >
              <TooltipTrigger
                render={<DropdownMenuTrigger render={triggerButton} />}
              />
              <TooltipContent>
                {t("credentialGift.copyToProfile")}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <DropdownMenuContent
            align="end"
            className="w-auto min-w-52 max-w-72"
            data-slot={`${dataSlot}-menu`}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-foreground font-sans text-xs normal-case tracking-normal">
                {t("credentialGift.copyToProfile")}
              </DropdownMenuLabel>
              {targets.map((profile) => {
                const hint = previews[profile.id];
                return (
                  <DropdownMenuItem
                    key={profile.id}
                    disabled={busy || hint === "incompatible"}
                    onClick={() => void startGift(profile.id)}
                    data-slot={`${dataSlot}-target-${profile.id}`}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {profile.name}
                    </span>
                    {hint && (
                      <span
                        className={cn(
                          "text-muted-foreground ml-auto text-xs",
                          hint === "replace" && "text-foreground",
                        )}
                      >
                        {t(
                          hint === "new"
                            ? "credentialGift.hintNew"
                            : hint === "replace"
                              ? "credentialGift.hintReplace"
                              : "credentialGift.hintMismatch",
                        )}
                      </span>
                    )}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {canOffer && (
        <span role="status" className="sr-only">
          {doneTarget !== null ? triggerLabel : ""}
        </span>
      )}
      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setPending(null);
            setConfirmError(undefined);
          }
        }}
      >
        <AlertDialogContent data-slot={`${dataSlot}-confirm-dialog`}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {replacesKey
                ? t("credentialGift.confirmTitle", {
                    target: pending?.plan.targetName ?? "",
                  })
                : t("credentialGift.confirmCopyTitle", {
                    target: pending?.plan.targetName ?? "",
                  })}
            </AlertDialogTitle>
            <AlertDialogDescription>{dialogBody}</AlertDialogDescription>
          </AlertDialogHeader>
          {confirmError && (
            <p role="alert" className="text-destructive text-xs">
              {confirmError}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {t("action.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              type="button"
              variant={replacesKey ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void confirmGift()}
            >
              {replacesKey
                ? t("credentialGift.replaceAction")
                : t("credentialGift.copyAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
