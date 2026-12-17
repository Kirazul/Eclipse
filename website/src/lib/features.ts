// The official page's "Everything in one overlay" grid, word for word, with a
// link wherever the Wardrobe has something to show for that feature. Incarnations,
// spell visuals and procs have none: the overlay keeps them out of look codes.

export interface Feature {
  title: string;
  body: string;
  /** A real WoW icon in /wow/ui, 56 px. */
  icon: string;
  href?: string;
  /** The link shows published looks, so it waits until there can be some. */
  needsPosts?: boolean;
}

const category = (name: string) => `/community-gallery?category=${encodeURIComponent(name)}`;
const tag = (name: string) => `/community-gallery?tag=${encodeURIComponent(name)}`;

export const FEATURES: Feature[] = [
  { title: "Wardrobe", icon: "achievement_transmog_collections", body: "Every item appearance and set in the game, previewed on your character before you wear it.", href: category("Armor") },
  { title: "Customization", icon: "ability_rogue_disguise", body: "Race, sex, skin, hair and face, with custom colours for skin, hair and eyes.", href: category("Race morph"), needsPosts: true },
  { title: "Mounts", icon: "ability_mount_ridinghorse", body: "Every mount, shown at full size. Browse the list or let the randomizer choose.", href: category("Mounted"), needsPosts: true },
  { title: "Creature morph", icon: "spell_nature_polymorph", body: "Take the form of any creature the client can render.", href: category("Creature morph"), needsPosts: true },
  { title: "Enchants", icon: "trade_engraving", body: "Any enchant effect on either weapon, and a colour of your choice for each weapon slot.", href: tag("enchant"), needsPosts: true },
  { title: "Incarnations", icon: "ability_druid_treeoflife", body: "Druid forms, warlock demons, hunter pets, ammunition and hearthstones." },
  { title: "Spell visuals", icon: "spell_arcane_arcane03", body: "Give any of your spells or auras the visuals of another, and recolour them." },
  { title: "Procs", icon: "spell_holy_divineillumination", body: "Change how an aura looks, or how a spell looks while an aura is active." },
  { title: "Optimize", icon: "trade_engineering", body: "Hide other players’ spell effects in raids for a higher frame rate. Boss mechanics are always shown." },
  { title: "Titles", icon: "inv_scroll_11", body: "Any title on your name, or text of your own, in the colours you choose." },
  { title: "Effects", icon: "spell_holy_avenginewrath", body: "3D models such as wings and capes, attached to your character and animated.", href: category("Cosmetics"), needsPosts: true },
  { title: "Colour", icon: "inv_misc_gem_variety_01", body: "Recolour units and the world around you, and outline units by type." },
  { title: "World", icon: "inv_misc_map_01", body: "Time of day, weather, sky, fog, draw distance and field of view." },
  { title: "Font", icon: "inv_inscription_tradeskill01", body: "Sharp text at any resolution, and restyled floating combat text." },
  { title: "Loadouts", icon: "inv_misc_bag_10", body: "Save complete looks, share them as a code, and assign one to each specialization.", href: "/loadouts" },
  { title: "Multiplayer", icon: "achievement_guildperk_mrpopularity", body: "Other Eclipse users see your look, and you see theirs. You choose what is shared." },
];
