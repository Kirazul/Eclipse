import "server-only";
import { adminConfigured, discordIdOfLook, roleLeaving, roleLeft, swapRoleHolder } from "@/lib/data/admin";
import { botConfigured, setRole } from "@/lib/discord-bot";

// The community server's one earned role, Look of the Week: the player behind this week's
// winner, one person at a time. It needs its role id set, the server's id and the bot's
// token; with any missing, nothing is handed out.

const guild = () => process.env.DISCORD_GUILD_ID ?? "";
const weekRole = () => process.env.DISCORD_WEEK_ROLE_ID ?? "";

const ready = (role: string) => Boolean(role && guild() && botConfigured() && adminConfigured());

/**
 * Moves the Look of the Week role to the winner's player, or takes it back in a quiet week.
 * A player Discord failed to take it from stays on the list, and is asked for again next week.
 */
export async function crownLookOfTheWeek(look: string | null) {
  if (!ready(weekRole())) return;
  const winner = look ? await discordIdOfLook(look) : null;
  await swapRoleHolder("look_of_the_week", winner);
  for (const member of await roleLeaving("look_of_the_week")) {
    const gone = await setRole(guild(), member, weekRole(), false, "Another look is the Look of the Week").catch((e) => {
      // Out of reach is not taken back: the winner still gets the role, and this waits a week.
      console.error("Taking the Look of the Week role back failed:", e);
      return false;
    });
    if (gone) await roleLeft("look_of_the_week", member);
  }
  if (winner) await setRole(guild(), winner, weekRole(), true, "Made the Eclipse Look of the Week");
}
