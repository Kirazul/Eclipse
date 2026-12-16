import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { Toaster } from "sonner";
import { CommandMenu } from "@/components/command-menu";
import { SiteAnalytics } from "@/components/site-analytics";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { UmbraPass } from "@/components/umbra-pass";
import { Sprite } from "@/components/site/icons";
import { SupportDialog } from "@/components/site/support-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { OPEN_GRAPH, siteUrl } from "@/lib/site";
import { linkedRolesConfigured } from "@/lib/linked-roles";
import { supabaseConfigured, supabaseUrl } from "@/lib/supabase/config";
import "./globals.css";

// Onest for text and UI, Unbounded for display (DESIGN.md). Each has its Cyrillic
// letters in a second file. That one comes first in its stack, but its unicode-range
// limits it to Cyrillic, so an English page never downloads it. No fallback face:
// the latin file, next in the stack, already has one. Font loader options must be
// literals, so the range is written out twice.
const onest = localFont({
  src: "./fonts/onest-latin.woff2",
  weight: "100 900",
  variable: "--font-onest",
  display: "swap",
});
const onestCyrillic = localFont({
  src: "./fonts/onest-cyrillic.woff2",
  weight: "100 900",
  variable: "--font-onest-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" }],
});
const unbounded = localFont({
  src: "./fonts/unbounded-latin.woff2",
  weight: "200 900",
  variable: "--font-unbounded",
  display: "swap",
});
const unboundedCyrillic = localFont({
  src: "./fonts/unbounded-cyrillic.woff2",
  weight: "200 900",
  variable: "--font-unbounded-cyrillic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116" }],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("site");
  return {
    metadataBase: new URL(siteUrl),
    title: { default: t("title"), template: "%s · Eclipse" },
    description: t("description"),
    icons: { icon: "/assets/img/icon-32.png", apple: "/assets/img/icon-180.png" },
    openGraph: { ...OPEN_GRAPH, title: t("title"), description: t("ogDescription") },
    twitter: { card: "summary_large_image", images: ["/assets/img/og-image.jpg"] },
  };
}

export const viewport: Viewport = {
  themeColor: "#0b0a09",
  colorScheme: "dark",
  viewportFit: "cover",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const locale = await getLocale();
  const t = await getTranslations("layout");
  // Players' pictures come from the database's file storage, on its own host. Opening that
  // connection with the HTML saves a round trip before the Gallery's first pictures. A plain
  // <link>, which React puts in <head>: ReactDOM.preconnect does nothing in a server component.
  const pictureHost = supabaseConfigured() ? new URL(supabaseUrl).origin : null;
  return (
    // The font variables go on <html>, because that is where --sans reads them.
    <html
      lang={locale}
      data-scroll-behavior="smooth"
      className={`dark ${onest.variable} ${onestCyrillic.variable} ${unbounded.variable} ${unboundedCyrillic.variable}`}
    >
      <body className="antialiased">
        {pictureHost && <link rel="preconnect" href={pictureHost} />}
        <Sprite />
        <a className="skip" href="#main">{t("skip")}</a>
        <NextIntlClientProvider>
        <NuqsAdapter>
          <TooltipProvider>
            <SiteHeader signIn={supabaseConfigured()} linkedRoles={linkedRolesConfigured()} />
            {children}
            <SiteFooter />
            <UmbraPass />
            <CommandMenu />
            <SupportDialog />
            <Toaster
              position="bottom-center"
              theme="dark"
              toastOptions={{
                classNames: { description: "!text-[#55524c]" },
                style: {
                  background: "var(--ink)",
                  border: "0",
                  color: "var(--void)",
                  borderRadius: 999,
                  fontFamily: "var(--sans)",
                },
              }}
            />
          </TooltipProvider>
        </NuqsAdapter>
        </NextIntlClientProvider>
        {/* Only the live site counts visits: not previews, a clone or a local build. */}
        {process.env.VERCEL_ENV === "production" && <SiteAnalytics />}
      </body>
    </html>
  );
}
