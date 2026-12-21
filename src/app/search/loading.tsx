import { useTranslations } from "next-intl";

/** The search page in outline: its filters, then a list of results. */
export default function SearchLoading() {
  const t = useTranslations("loading");
  return (
    <main id="main" className="wrap grid min-h-svh animate-pulse grid-cols-[minmax(0,1fr)] gap-6 py-10 lg:grid-cols-[15rem_minmax(0,1fr)]" role="status" aria-label={t("search")}>
      <div className="flex flex-col gap-4">
        <div className="h-9 w-48 rounded-md bg-surface" />
        <div className="h-10 rounded-md bg-surface" />
        <div className="hidden h-48 rounded-md bg-surface lg:block" />
      </div>
      <div className="flex flex-col gap-4">
        <div className="h-80 rounded-lg border border-line bg-surface" />
        <div className="h-48 rounded-lg border border-line bg-surface" />
      </div>
    </main>
  );
}
