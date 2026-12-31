/** One settings row shared by Provider, Search, TTS and Connect credential
 * editors: pick another live Profile and gift the stored secret to its own
 * independent keyRef. `AlertDialog` is used only to confirm replacing a key
 * (or a mismatched TTS endpoint) on the target. */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { ChoicePicker } from "./choice-picker";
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

export function GiftCredentialRow({
  source,
  refreshKey,
  dataSlot,
}: {
  source: CredentialGiftSource;
  /** Parent's masked hint or status token; re-checks source key after saves. */
  refreshKey?: unknown;
  dataSlot: string;
}) {
  const { t } = useTranslation();
  const profiles = useSyncExternalStore(subscribeUserData, listProfiles);
  const targets = useMemo(
    () => profiles.filter((p) => p.id !== source.sourceProfileId),
    [profiles, source.sourceProfileId],
  );
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const effectiveTargetId = targets.some((p) => p.id === targetId)
    ? targetId
    : (targets[0]?.id ?? "");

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

  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const [pendingPlan, setPendingPlan] = useState<CredentialGiftPlan | null>(
    null,
  );
  const doneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (doneTimer.current !== null) clearTimeout(doneTimer.current);
    },
    [],
  );

  const markDone = () => {
    setDone(true);
    if (doneTimer.current !== null) clearTimeout(doneTimer.current);
    doneTimer.current = setTimeout(() => setDone(false), 1500);
  };

  const spec = () => ({
    ...source,
    targetProfileId: effectiveTargetId,
  });

  const startGift = async () => {
    if (busy || !effectiveTargetId || !hasSourceKey) return;
    setBusy(true);
    setError(undefined);
    try {
      const plan = await inspectCredentialGift(spec());
      if (plan.confirmReasons.length > 0) {
        setPendingPlan(plan);
      } else {
        await executeCredentialGift(spec(), { confirmOverwrite: false });
        markDone();
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const confirmGift = async () => {
    if (!pendingPlan || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await executeCredentialGift(spec(), { confirmOverwrite: true });
      setPendingPlan(null);
      markDone();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const dialogBody = pendingPlan
    ? [
        ...(pendingPlan.confirmReasons.includes("targetKey")
          ? [
              t("credentialGift.confirmKeyBody", {
                item: pendingPlan.itemName,
                target: pendingPlan.targetName,
              }),
            ]
          : []),
        ...(pendingPlan.confirmReasons.includes("ttsEndpoint")
          ? [
              t("credentialGift.confirmTtsBody", {
                target: pendingPlan.targetName,
              }),
            ]
          : []),
      ].join(" ")
    : "";

  return (
    <>
      <Field orientation="horizontal" data-slot={`${dataSlot}-row`}>
        <FieldLabel htmlFor={`gift-${dataSlot}`}>
          {t("credentialGift.label")}
        </FieldLabel>
        <div className="flex items-center gap-2">
          <ChoicePicker
            id={`gift-${dataSlot}`}
            label={t("profile.target")}
            value={effectiveTargetId}
            items={targets.map((p) => ({ value: p.id, label: p.name }))}
            onValueChange={setTargetId}
            dataSlot={`${dataSlot}-target`}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={
              !hasSourceKey ||
              !effectiveTargetId ||
              targets.length === 0 ||
              busy
            }
            onClick={() => void startGift()}
            data-slot={dataSlot}
          >
            {done ? t("credentialGift.gifted") : t("credentialGift.action")}
          </Button>
        </div>
      </Field>
      {error && pendingPlan === null && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      <AlertDialog
        open={pendingPlan !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setPendingPlan(null);
            setError(undefined);
          }
        }}
      >
        <AlertDialogContent data-slot={`${dataSlot}-confirm-dialog`}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("credentialGift.confirmTitle", {
                target: pendingPlan?.targetName ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>{dialogBody}</AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>
              {t("action.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={() => void confirmGift()}
            >
              {t("credentialGift.action")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
