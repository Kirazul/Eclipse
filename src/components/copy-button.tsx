"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { copiedLook } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { copyText, copyTextWhenReady } from "@/lib/clipboard";
import { codeWithPicture } from "@/lib/code-with-picture";
import { cn } from "@/lib/utils";

const CONFIRM_MS = 1800;

export function CopyButton({
  code,
  look,
  label,
  toastTitle,
  toastHint,
  variant = "default",
  className,
  picture,
  pictureBytes,
  compact = false,
}: {
  code: string;
  /** The look this code belongs to, so the copy counts toward its card. */
  look?: string;
  label?: string;
  toastTitle?: string;
  toastHint?: string;
  variant?: "default" | "outline";
  className?: string;
  /** A link to the look's stored picture. The copied code carries it (ECA1:...~P1:...), made on the press. */
  picture?: string;
  /** The picture's bytes, where the page already holds them: a code pasted with its picture. */
  pictureBytes?: Uint8Array | null;
  /** On a phone, the icon alone: a full label covered the top of a two-column card. Its name stays for screen readers. */
  compact?: boolean;
}) {
  const t = useTranslations("copy");
  const text = label ?? t("label");
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy(event: React.MouseEvent) {
    // Cards are links; a copy must not open the drawer as well.
    event.preventDefault();
    event.stopPropagation();
    // A look with a picture is copied with it, so the code shows it wherever it is pasted.
    // Never at the copy's cost: no picture in time, or none that can be made, copies the look alone.
    const copied = picture || pictureBytes
      ? await copyTextWhenReady(codeWithPicture(code, { bytes: pictureBytes, url: picture }))
      : await copyText(code);
    if (!copied) {
      toast.error(t("refused"));
      return;
    }
    setCopied(true);
    // Counting is the server's job and never the visitor's problem: a failure stays silent.
    if (look) copiedLook(look).catch(() => {});
    toast.success(toastTitle ?? t("toast"), { description: toastHint ?? t("hint") });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), CONFIRM_MS);
  }

  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      onClick={copy}
      aria-label={copied ? t("copied") : text}
      className={cn("nums min-w-28 gap-1.5", compact && "max-sm:size-8 max-sm:min-w-0 max-sm:px-0", className)}
    >
      {copied ? <Check className="size-4" strokeWidth={2} /> : <Copy className="size-4" strokeWidth={1.5} />}
      <span className={cn(compact && "max-sm:sr-only")}>{copied ? t("copied") : text}</span>
    </Button>
  );
}
