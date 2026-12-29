import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldLegend, FieldSet } from "@/components/ui/field";

export function LicenseNotices() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<"loading" | "error" | "ready">(
    "loading",
  );
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/licenses/THIRD-PARTY-NOTICES.txt")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then(
        (body) => {
          if (cancelled) return;
          setText(body);
          setStatus("ready");
        },
        () => {
          if (cancelled) return;
          setStatus("error");
        },
      );
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setCopied(false);
      }, 1500);
    } catch {
      // Clipboard unavailable or denied: keep the copy label unchanged.
    }
  };

  return (
    <FieldSet className="gap-3">
      <FieldLegend>{t("preferences.licenses.title")}</FieldLegend>
      {status === "loading" && (
        <p className="text-muted-foreground text-xs">
          {t("preferences.licenses.loading")}
        </p>
      )}
      {status === "error" && (
        <p className="text-destructive text-xs">
          {t("preferences.licenses.error")}
        </p>
      )}
      {status === "ready" && (
        <>
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="xs" onClick={onCopy}>
              {copied ? <Check /> : <Copy />}
              {copied
                ? t("preferences.licenses.copied")
                : t("preferences.licenses.copy")}
            </Button>
          </div>
          <pre
            data-slot="aui_license-notices"
            className="bg-muted/40 max-h-96 overflow-auto rounded-xl p-3 font-mono text-xs whitespace-pre-wrap select-text"
          >
            {text}
          </pre>
        </>
      )}
    </FieldSet>
  );
}
