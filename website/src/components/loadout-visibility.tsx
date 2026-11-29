"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { saveLoadout } from "@/app/actions";
import { reach } from "@/lib/reach";
import { cn } from "@/lib/utils";

/**
 * Private or Public, the one choice a loadout has. Two words side by side with the chosen
 * one lit, so the state reads without knowing what a switch means, and a press on the
 * other one changes it. Public stays unavailable until there is a picture to show.
 */
export function VisibilityChoice({ name, isPublic, canBePublic, busy = false, onChange }: {
  /** The loadout, for anyone who hears the control without seeing its card. */
  name: string;
  isPublic: boolean;
  canBePublic: boolean;
  busy?: boolean;
  onChange: (isPublic: boolean) => void;
}) {
  const t = useTranslations("loadouts");
  const side = (on: boolean) =>
    cn(
      "rounded-full px-3 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50",
      on === isPublic ? (on ? "bg-amber text-amber-ink" : "bg-surface-raised text-ink") : "text-ink-dim hover:text-ink",
    );
  return (
    <div role="group" aria-label={t("visibility", { name })} className="inline-flex shrink-0 rounded-full border border-line p-0.5">
      <button type="button" aria-pressed={!isPublic} disabled={busy} onClick={() => isPublic && onChange(false)} className={side(false)}>
        {t("private")}
      </button>
      <button
        type="button"
        aria-pressed={isPublic}
        disabled={busy || (!isPublic && !canBePublic)}
        onClick={() => !isPublic && onChange(true)}
        className={side(true)}
      >
        {t("public")}
      </button>
    </div>
  );
}

/** The choice on a loadout's card: a press makes it so, and the card says what happened. */
export function LoadoutVisibility({ setId, name, isPublic, canBePublic }: {
  setId: string;
  name: string;
  isPublic: boolean;
  canBePublic: boolean;
}) {
  const t = useTranslations("loadouts");
  const openIt = useTranslations("decoder")("openIt");
  const unreachable = useTranslations("layout")("unreachable");
  const router = useRouter();
  const [busy, start] = useTransition();

  function change(next: boolean) {
    start(async () => {
      const r = await reach(() => saveLoadout({ setId, isPublic: next }), unreachable);
      if (!r.ok) {
        const existing = "existing" in r ? r.existing : undefined;
        toast.error(r.error, existing ? { action: { label: openIt, onClick: () => router.push(`/community-gallery/${existing}`) } } : undefined);
        return;
      }
      const look = r.value.lookId;
      toast.success(
        next ? t("nowPublic", { name }) : t("nowPrivate", { name }),
        look ? { action: { label: openIt, onClick: () => router.push(`/community-gallery/${look}`) } } : undefined,
      );
      router.refresh();
    });
  }

  return <VisibilityChoice name={name} isPublic={isPublic} canBePublic={canBePublic} busy={busy} onChange={change} />;
}
