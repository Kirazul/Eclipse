"use client";

import { ArrowBigUp } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { votedLooks, voteOutfit } from "@/app/actions";
import { voteReader } from "@/lib/my-votes";
import { SESSION_COOKIE } from "@/lib/use-account";
import { cn } from "@/lib/utils";

// One reader for the whole page, so every card's button shares one request.
const hasVoted = voteReader(votedLooks, () => SESSION_COOKIE.test(document.cookie));

/** With `hideZero`, as on a card, the count shows once there is one: a row of zeros says nothing. */
export function UpvoteButton({ id, count, className, hideZero = false }: { id: string; count: number; className?: string; hideZero?: boolean }) {
  const t = useTranslations("upvote");
  const locale = useLocale();
  const [voted, setVoted] = useState(false);
  const [shown, setShown] = useState(count);
  // A fresh count from the server, after a revalidation, replaces the one on screen.
  const [given, setGiven] = useState(count);
  if (count !== given) {
    setGiven(count);
    setShown(count);
  }
  // The vote the server last said it holds, `voted` null until it has: what a failed click goes back to.
  const held = useRef<{ voted: boolean | null; count: number }>({ voted: null, count });
  // Clicks not answered yet. Next sends them one at a time, so the last answer is the latest click's.
  const waiting = useRef(0);

  useEffect(() => {
    held.current.count = count;
  }, [count]);

  useEffect(() => {
    let live = true;
    void hasVoted(id).then((v) => {
      // A vote the server has counted since is newer than this.
      if (!live || held.current.voted !== null) return;
      held.current.voted = v;
      // A click on its way already says what the visitor wants.
      if (waiting.current === 0) setVoted(v);
    });
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <button
      type="button"
      aria-label={voted ? t("remove", { count: shown }) : t("label", { count: shown })}
      aria-pressed={voted}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        const up = !voted;
        waiting.current++;
        setVoted(up);
        setShown((n) => Math.max(n + (up ? 1 : -1), 0));
        const answered = (error?: string) => {
          if (--waiting.current > 0) return;
          setVoted(held.current.voted ?? false);
          setShown(held.current.count);
          if (error) toast.error(error);
        };
        void voteOutfit(id, up).then(
          (r) => {
            if (!r.ok) return answered(r.error);
            held.current = { voted: up, count: r.value };
            answered();
          },
          () => answered(t("failed")),
        );
      }}
      className={cn(
        "nums flex h-8 items-center gap-1 rounded-sm border border-line px-2 text-sm text-ink-dim transition-colors hover:border-line-strong hover:text-ink",
        className,
        // After the caller's classes, so a card's own text colour cannot unlight it.
        voted && "border-amber/60 text-amber hover:border-amber hover:text-amber",
      )}
    >
      <ArrowBigUp className="size-4" strokeWidth={1.5} fill={voted ? "currentColor" : "none"} />
      {(shown > 0 || !hideZero) && shown.toLocaleString(locale)}
    </button>
  );
}
