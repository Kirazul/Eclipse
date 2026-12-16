# Eclipse web: design

Planning notes for the /awwwards redesign (started 2026-12-16). The site before it is tagged `pre-redesign-2026-12-16` (branch `backup/pre-redesign-2026-12-16`); restoring it is a revert to that tag.

## Brief

- **Subject:** Eclipse, a free overlay for World of Warcraft 3.3.5a that puts any appearance, mount, spell visual and race on your own character, plus this site: the Community Gallery of looks, Loadouts, the Dressing room and game sync.
- **Audience:** players of 3.3.5a realms, mostly arriving from Discord links to one look, then the Gallery, then the download.
- **Job:** in order, let a visitor see a look and copy its code in one click; get the overlay installed; bring looks back to the Gallery.
- **Assets:** the emblem (gold to magenta ring around a dark disc), the hero painting (a figure in front of an eclipsed sun), real community screenshots, real WoW icons, slot textures and quality colours, the overlay's palette (`UiTheme.cpp`, accent #e8902e).
- **Constraints (CLAUDE.md):** authentic WoW and Eclipse art only, real data only, the overlay is the reference for UI and colour, no infrastructure details in copy, English and Russian, a look is one page, 3D loads only on request, nothing multiplies reads from the pack host.
- **Assumption:** app pages (Loadouts, Dressing room, Sets, moderation) take the new system and the jury fixes but keep their structure; the home page, Gallery, look page, guide and 404 are recomposed.

## Concepts

| | A. Totality (name) | B. The paper doll (material) | C. The runway (community) |
|---|---|---|---|
| Idea | Every look is revealed the way an eclipse reveals the corona: a dark disc passes over and leaves only the ring of light, the way Eclipse lays an appearance over your real gear | Every page is a character pane: slots down the sides, the figure in the middle, every link an item with a real tooltip | The Gallery is a transmog contest: looks walk out one at a time, the crowd upvotes, Look of the Week wears the crown |
| Anchor | the name, the emblem's ring, the hero's eclipsed sun, and transmog itself (one appearance covering another) | WotLK's character frame, slot textures and item quality colours | players' mog contests, upvotes and the real Look of the Week record |
| Layout | circles against a hard grid: the disc and ring frame each look; content sits in the lit rim | paper doll: two slot columns around a stage | a catwalk: one look at a time, large, with a queue |
| Motion verb | occlude: a disc slides across and the light rims around it | equip: an icon snaps into its slot with a quality glow | step forward: looks come out of depth toward the viewer |
| Signature | the home hero runs one eclipse (scroll + slow idle drift): first contact, totality with the Gallery's newest look lit in the corona, then the "diamond ring" burst on Download. Page transitions are the disc crossing the viewport | home paper doll fills its slots from this week's top look, piece by piece | a scroll-pinned runway of this week's looks, ending on the winner |
| Screenshot | totality: black disc, amber corona, a real look inside the ring | a full paper doll of a community look | the winner at the end of the runway |
| 404 | the moon alone, no sun behind it | an empty paper doll | an empty runway |
| Scores (orig/fit/feas/port) | 4 / 5 / 4 / 2 | 3 / 5 / 4 / 2 | 3 / 4 / 4 / 3 |

**Recommended: A, Totality.** It comes from things Eclipse already owns (the name, the emblem, the hero painting), it reaches every page (rings on looks, the disc as the transition, the empty 404), and it needs no WebGL: clip-path circles and gradients carry it, which keeps phones fast. From B it keeps the Dressing room's paper doll, which is already the right layout for that page. From C it takes the crown for Look of the Week on the home page.

Risk in B: it leans hardest on copying the game's own interface, so the site would read as a WoW UI skin rather than Eclipse.

## Concept card (picked 2026-12-16: A, Totality)

```
Idea:        Eclipse reveals a look the way an eclipse reveals the corona: a dark disc passes over, and the light that is left shows what matters.
Metaphor:    a total solar eclipse: the moon's limb, the umbra, the corona, the bead of light at third contact.
Signature:   the moon's limb rises over the key art as you leave the hero: a giant dark disc with a corona rim (gold into prominence magenta, the emblem's own ring) that becomes the ground of the Gallery below. It is CSS only: one huge circle, a still rim drawn with a conic gradient, and the art drifting slower than the page as the limb rises (scroll-driven, static without support).
Emotion:     the hush before totality: dark, warm, a little ceremonial, then the light of real players' looks.
Motion verb: occlude: a disc slides across, the light rims around it.
Screenshot:  the hero's first frame: centred headline over the key art, the moon's glowing limb rising at the fold.
```

The limb appears twice: rising out of the hero, and setting into the footer. Nowhere else, so it stays an event.

## System

**Palette** (from the emblem, the key art and the overlay's `UiTheme.cpp`):

| Role | Name | Hex | Use |
|---|---|---|---|
| ground | umbra | #0b0a09 | page, the moon's disc |
| surface | penumbra | #151311 / #1c1a17 / #24211e | panels, raised, high |
| ink | daylight | #f4efe6 | text |
| muted | ash | #b0a99d (dim), #8c867c (faint) | secondary text, AA on umbra |
| accent | corona | #e8902e | the overlay's kAccent: primary actions, focus, the rim |
| accent 2 | prominence | #d23fb0 | the emblem's magenta end: only inside the corona rim and the diamond-ring flash |
| warm | gold #f7c34a, ember #ff8a2a | the emblem's warm pair, the rim's start |

No pure white. Quality colours and slot art stay exactly as the game draws them.

**Type:** Newsreader (display serif, 300 to 600) for headings, set at 400 with tracking from -0.01em (small) to -0.02em (hero), and Inter (latin + Cyrillic, variable) for text and UI, body 16 to 18 px, leading 1.55. Codes stay in the system mono. Self-hosted woff2 in `src/app/fonts`. Russian headings fall back to Georgia, since Newsreader has no Cyrillic. Changed on 2026-12-16: the redesign first used Unbounded and Onest, and seolyam found Unbounded too round and too loud, so the site went back to its earlier pair.

Scale: mega clamp(2.6rem, 1rem + 6.2vw, 6.25rem); xl clamp(2rem, 1.2rem + 3vw, 3.75rem); l clamp(1.5rem, 1.1rem + 1.4vw, 2.25rem); m 1.25rem; body 1rem to 1.0625rem; s 0.875rem; xs 0.75rem.

**Grid:** 12 columns, wrap 76rem, gutter clamp(1.25rem, 4vw, 2.5rem). Text hangs from column 1; secondary blocks start on column 7. Section rhythm varies: tight (look of the week into the gallery wall), airy (before the features index), full viewport (hero).

**Shape:** circles belong to the brand and to actions (the disc, avatars, pills, the slot hexes keep the game's shape). Everything that holds content is a soft rectangle at 0.5rem. Nothing else.

**Motion:** one ease, `cubic-bezier(0.65, 0, 0.35, 1)` for things that cross (discs, curtains, 600 to 900 ms) and its out half `cubic-bezier(0.33, 1, 0.68, 1)` for small replies (150 to 300 ms). Big moves slower than small. Everything is CSS: transitions, keyframes and scroll-driven animations (`animation-timeline`) behind `@supports`; without support the page is still and complete. Reduced motion: no limb drift, no curtain, no rim turn, no art drift.

**One treatment per role (the verb, occlude):**
- primary pill: a dark disc slides in from the left and covers the amber fill; the label turns amber, the rim stays: the button is eclipsed.
- secondary pill: the reverse, an amber disc slides in under the label.
- look cards and screenshots: the frame lights a corona rim (inset amber glow) and the picture drifts 1.5% larger.
- nav: a small disc (the moon) sits under the current page and slides to a hovered link.
- inline links: underlined at rest; the underline thickens and turns ink on hover.
- utility links (footer, legal): colour only.

**Idle:** the key art's ash, embers and lightning keep the hero alive at rest, and the Dressing room's waiting moon breathes. The corona rim holds still: turning it repainted the whole cap on every frame and cost scroll smoothness on phones (pass 1 measured 29 to 36 fps). Under reduced motion, nothing moves.

**Page transition:** on every client navigation the umbra passes: a dark disc crosses the viewport left to right over 700 ms, above the new page, pointer-events off. No exit animation, so no route is held back.

## Composition

Home (each family once):

```
1 Poster (hero, kept centred as Kirazul asked)
  [ key art, full bleed, ash + embers                       ]
  [            A wardrobe for World of Warcraft (mega)      ]
  [            lead / Download  Browse / Discord            ]
  [ ___________________ moon's limb + corona rim __________ ]   <- the fold
2 Asymmetric pair (Look of the Week, on the umbra)
  [ screenshot cols 1-7        ] [ crown, title, creator, cols 8-12 ]
3 Gallery wall (from the Gallery)
  [ poster ][ poster, +3rem ][ poster ][ poster, +3rem ]
4 Index list (everything in one overlay)
  [ Wardrobe ............ body ][ Customization ...... body ]   two lists of 8
5 Sequence (download)
  [ Download Eclipse (xl), buttons     ][ 1 Extract  2 Copy  3 Play ]
6 Statement (Eclipse is free)
  [ centred statement, ways in one row, wallets as one tabbed panel ]
7 Footer finale
  [ the limb setting ][ ECLIPSE (giant) ][ links ][ legal, credit ]
```

404: the moon alone: a dark disc with a faint rim and no sun behind it, the message under it.

Look page: the screenshot column stays in view (sticky) while the pieces and comments scroll, so the left side is never empty.
