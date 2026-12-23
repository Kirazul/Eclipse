"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useDeferredValue, useState, useSyncExternalStore } from "react";
import { HoverLink } from "@/components/hover-link";
import { Input } from "@/components/ui/input";
import type { MountCard } from "@/lib/viewer/mounts";

// 641 mounts at once was ~4 MB of pictures from the pack host; a page of them is enough to browse.
const FIRST = 60;
const MORE = 120;
// Kept for the tab, so Back from a mount far down the list finds it still shown.
const KEY = "mounts-shown";

function remember(limit: number) {
  try { sessionStorage.setItem(KEY, String(limit)); } catch { /* storage off: the list starts short again */ }
}

function remembered() {
  try { return Math.max(FIRST, Number(sessionStorage.getItem(KEY)) || 0); } catch { return FIRST; /* storage off */ }
}
/** Only this list writes it, and the list redraws itself when it does. */
const never = () => () => {};

const KINDS = [
  { value: "all", label: "all" },
  { value: "flying", label: "flying" },
  { value: "ground", label: "ground" },
] as const;

/** Every mount, searchable by name, each opening on its own animated stage. */
export function MountGrid({ mounts }: { mounts: MountCard[] }) {
  const t = useTranslations("mounts");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]["value"]>("all");
  const before = useSyncExternalStore(never, remembered, () => FIRST);
  const [asked, setLimit] = useState(FIRST);
  const limit = Math.max(before, asked);
  const q = useDeferredValue(query.trim().toLowerCase());
  const shown = mounts.filter(
    (m) => (kind === "all" || m.flying === (kind === "flying")) && (!q || m.name.toLowerCase().includes(q)),
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t("search")}
          placeholder={t("searchCount", { count: mounts.length })}
          className="max-w-sm"
        />
        <div className="flex gap-1.5" role="group" aria-label={t("kind")}>
          {KINDS.map((k) => (
            <button key={k.value} type="button" className="pill" aria-pressed={kind === k.value} onClick={() => setKind(k.value)}>
              {t(k.label)}
            </button>
          ))}
        </div>
      </div>
      {!shown.length && <p className="text-sm text-ink-dim">{t("none")}</p>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {shown.slice(0, limit).map((m) => (
          <li key={m.id}>
            <HoverLink href={`/mounts/${m.id}`} className="group flex flex-col overflow-hidden rounded-md border border-line bg-surface transition-colors hover:border-line-strong">
              <span className="relative aspect-square bg-surface-high">
                {m.poster && <Image src={m.poster} alt="" fill unoptimized sizes="12rem" className="object-contain p-2 transition-transform group-hover:scale-105" />}
              </span>
              <span className="flex flex-col gap-0.5 p-2">
                <span className="truncate text-sm">{m.name}</span>
                <span className="text-xs text-ink-faint">
                  {m.flying ? t("flying") : t("ground")}{m.colours > 1 ? t("colours", { count: m.colours }) : ""}
                </span>
              </span>
            </HoverLink>
          </li>
        ))}
      </ul>
      {shown.length > limit && (
        <button type="button" className="pill self-center" onClick={() => { setLimit(limit + MORE); remember(limit + MORE); }}>
          {t("showMore", { count: Math.min(MORE, shown.length - limit) })}
        </button>
      )}
    </div>
  );
}
