import "server-only";
import { adminConfigured, discordIdOfLook, swapRoleHolder } from "@/lib/data/admin";
import { botConfigured, setRole } from "@/lib/discord-bot";

// The community server's one earned role, Look of the Week: the player behind this week's
// winner, one person at a time. It needs its role id set, the server's id and the bot's
// token; with any missing, nothing is handed out.

const guild = () => process.env.DISCORD_GUILD_ID ?? "";
const weekRole = () => process.env.DISCORD_WEEK_ROLE_ID ?? "";

const ready = (role: string) => Boolean(role && guild() && botConfigured() && adminConfigured());

/** Moves the Look of the Week role to the winner's player, or takes it back in a quiet week. */
export async function crownLookOfTheWeek(look: string | null) {
  if (!ready(weekRole())) return;
  const winner = look ? await discordIdOfLook(look) : null;
  const previous = await swapRoleHolder("look_of_the_week", winner);
  if (previous && previous !== winner) {
    await setRole(guild(), previous, weekRole(), false, "Another look is the Look of the Week");
  }
  if (winner) await setRole(guild(), winner, weekRole(), true, "Made the Eclipse Look of the Week");
}
