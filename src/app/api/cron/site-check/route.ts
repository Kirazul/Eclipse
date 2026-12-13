import { postWebhook } from "@/lib/discord";
import { siteUrl } from "@/lib/site";
import { checkSite } from "@/lib/site-check";

const RED = 0xe5484d;

// Called by Vercel's scheduler (vercel.json crons) every day. It opens the site's main
// pages as a visitor would and, only when something is broken, tells the moderators'
// channel (DISCORD_MOD_WEBHOOK_URL) what, so a broken page is not first found by players.
export async function GET(request: Request) {
  // Vercel sends this header when CRON_SECRET is set. With no secret, nothing passes.
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response(null, { status: 401 });
  }
  const problems = await checkSite();
  if (!problems.length) return Response.json({ problems });

  console.error("The site check found problems:", problems);
  const hook = process.env.DISCORD_MOD_WEBHOOK_URL;
  if (hook) {
    await postWebhook(hook, [{
      title: `Site check: ${problems.length === 1 ? "1 problem" : `${problems.length} problems`}`,
      url: siteUrl,
      description: problems.map(({ path, problem }) => `\`${path}\` ${problem}`).join("\n").slice(0, 4000),
      color: RED,
      footer: { text: "Daily check" },
    }]);
  }
  // A failed run shows in the scheduler's log too.
  return Response.json({ problems }, { status: 500 });
}
