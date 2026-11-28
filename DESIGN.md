# Turf: visual direction

**One line:** a field survey chart on a war-room table. The map is printed on chart paper. Everything else is the HUD: ink, hairlines, stencils and stamps around the edge of the chart.

The map is the hero on every main screen. Panels sit beside or under it, never on top of it, except for the tile sheet on phones.

## 1. Principles

1. **Colour means a person.** The UI chrome is ink on paper. The only saturated colours on screen are player colours (and one signal red for lives and losses). If something is coloured, it belongs to someone.
2. **Printed, not glowing.** Flat ink, hairlines, hatching, registration ticks. No gradients, glows, blur or glass.
3. **Every mark carries data.** Contour lines show mastery, hatching shows decay, the stamp shows the last event. No ornament without information.
4. **Thumb first.** Phones are the main device: primary actions sit in the bottom 40 % of the screen, with tap targets of at least 44 px.

## 2. Type

| Role | Face | Use |
|---|---|---|
| Engraved | **IM Fell English SC** | Region names on the map, screen titles, subject names. Letter-spacing +0.06em. Never below 15 px. |
| HUD | **Barlow Semi Condensed** 500/600/700 | All UI text, questions, buttons. Body 16 px / 1.45. |
| Data | **Azeret Mono** 500 | Numbers: countdowns, mastery %, scores, grid references, timers. Tabular figures. |
| Stamp | **Big Shoulders Stencil Display** 800 | Stamps (CLAIMED, STOLEN, MISS), the big countdown numerals, round results. Uppercase only. |

Fonts are self-hosted in `/public/fonts` (woff2, latin subset).

**Scale** (px, mobile, then desktop ≥ 900 px):

| Token | Mobile | Desktop | Face |
|---|---|---|---|
| `--t-xs` | 12 | 12 | HUD 600, uppercase, +0.08em (labels, grid refs) |
| `--t-sm` | 14 | 14 | HUD 500 |
| `--t-md` | 16 | 17 | HUD 500 (body, questions) |
| `--t-lg` | 20 | 22 | HUD 600 / Engraved |
| `--t-xl` | 26 | 30 | Engraved (screen titles) |
| `--t-2xl` | 34 | 44 | Stamp (countdown, round score) |
| `--t-3xl` | 48 | 64 | Stamp (claim stamp) |

## 3. Colour

**Paper and ink (the chrome):**

| Token | Hex | Use |
|---|---|---|
| `--paper` | `#ECE5D4` | Chart paper: page and map background |
| `--paper-2` | `#E2D8C3` | Panels, sheets, the margin band of the chart |
| `--paper-3` | `#D6CAB0` | Pressed states, unclaimed tile fill |
| `--ink` | `#1F2A30` | Text, hairlines, borders |
| `--ink-2` | `#56636A` | Secondary text |
| `--ink-3` | `#8E8A7C` | Disabled, faint grid |
| `--contour` | `#B3A07C` | Contour lines, coast lines, hatching base |
| `--signal` | `#B8321F` | Lives, wrong answers, losses. Nothing else. |

**Player inks.** Six fixed colours. Each player picks one at sign-up, and no two players can hold the same one. Each ink is paired with a hatch angle and a monogram, so ownership still reads in greyscale and for colour-blind players.

| Ink | Hex | Hatch | Notes |
|---|---|---|---|
| Prussian | `#1D4F91` | 45° | |
| Vermilion | `#D2452B` | 135° | Kept clearly redder and lighter than `--signal`; signal is only used on chrome |
| Moss | `#3D7A2A` | 0° | Darker than vermilion, so the pair still separates for deuteranopes |
| Ochre | `#C8901A` | 90° | Ink text on ochre, paper text on the rest |
| Plum | `#7A3A6D` | 45° wide | |
| Cyan | `#13879C` | 135° wide | |

Rules: tile fill = ink at 88 % opacity, plus the owner's monogram in paper colour. Text on a player colour is always `--paper`, except on ochre, where it is `--ink`. Contrast is at least 4.5:1 for monograms.

## 4. Space and shape

- 4 px base. Scale: 4, 8, 12, 16, 24, 32, 48, 64.
- Corners: **0** for panels, sheets and buttons; 2 px only on inputs. No pill shapes except the lives pips (squares, not hearts).
- Borders: 1 px `--ink` hairlines. Emphasis uses a 2 px rule, never a shadow.
- Elevation: only buttons get a hard offset (2 px 2 px 0 `--ink`, like a rubber stamp), and they sink on press. Sheets and modals are separated by a rule and the paper tone.
- **Registration brackets:** framed panels use corner ticks (L-shaped, 10 px) instead of full boxes, like crop marks on a printed chart.

## 5. The map

- **Grid:** pointy-top hexes, axial coordinates. Each region (syllabus unit) is a landmass grown from a seed hex, so units read as islands or provinces separated by water (plain paper with faint wave hatching).
- **Margins:** a chart frame with grid references along the edges (A to L across, 1 to 9 down) in Azeret Mono, a scale bar, and a small compass. They give the map a place to live and help friends point at tiles ("C4 is open").
- **Region labels:** IM Fell English SC, letter-spaced, ink-2, placed over the region centroid. Unit number in mono beneath.
- **Tile states:**
  - *Uncharted* (nobody has started it): paper-3 fill, contour-coloured hex edge, short label in HUD 600 12 px.
  - *Surveyed by you* (in progress, below the claim threshold): concentric contour lines inside the hex, one ring per 20 % of your mastery. Your progress reads as elevation.
  - *Held* (claimed): the owner's ink fill, monogram, and the short label in paper colour.
  - *Fading* (owner's mastery decayed below the threshold): the owner's ink drawn as hatching only (no solid fill). Visibly weaker, and open to a raid.
  - *Due* (your cards in it are due for review): a small ink pin (circle with a dot) on the hex's top vertex.
  - *Raidable* (a rival holds it but your mastery is higher than theirs): a dashed ink outline (in your own colour) that marches slowly (stops with `prefers-reduced-motion`).
- **Selected tile:** 2 px ink outline plus a crosshair at the hex centre.
- **Motion:** a claim drops a stamp onto the tile (scale 1.4 to 1, with a 4° rotation, 180 ms). A steal wipes the hatch across. No idle animation except the raidable outline.

## 6. HUD and screens

- **Top bar (all screens):** subject name (Engraved), exam countdown in Stamp numerals ("T-1D 14H"), streak count and score in mono. On phones, 52 px tall.
- **Bottom bar (phones), left rail (desktop):** five tabs as text labels with small line icons drawn in SVG: MAP, PLAN (countdowns and orders), MOCKS, SQUAD (leaderboard and feed), NOTES (add material, card bank). Plain words beat theme words. No emoji anywhere.
- **Tile sheet:** slides up from the bottom (phones) or docks right (desktop). It shows the tile name, region, your mastery as a ruler-style bar with a tick at the claim threshold, the owner and the top three rivals with their mastery, cards due, and two stamped buttons: TRAIN and RAID.
- **Round (quiz) screen:** full screen, map hidden. At the top: three square lives pips, a ten-tick progress ruler and the combo count. The question sits on a "dispatch slip" (paper-2, corner brackets). MCQ options are full-width rows labelled A to D in mono. Feedback stamps CORRECT or MISS (signal red) across the slip, followed by a one-line explanation and the source.
- **Debrief:** the tile's mastery before and after on the ruler bar, a stamp if the tile was claimed or stolen, and NEXT (the plan's next tile) / BACK TO MAP.

## 7. Banned (checked on every screen)

- Inter, Roboto, system-font-only stacks, Poppins, Space Grotesk, Instrument Serif, Fraunces.
- Purple/indigo gradients, any gradient fill, gradient blobs or mesh backgrounds.
- A centred hero with headline, subline and two buttons. The login screen is the map itself, with a sign-in slip pinned in the margin.
- A grid of rounded cards with soft shadows; rounded corners on everything; glassmorphism and backdrop blur.
- Emoji as icons; sparkle icons; "AI-powered" or "magic" labels. AI generation is just called "Survey notes" or "Generate cards".
- Decorative filler: stock illustrations, abstract shapes, placeholder avatars, testimonial or feature sections.
- Toast stacks sliding in from the corner. Feedback appears in place, as a stamp or a line of text.
- Skeleton shimmer. Loading states use a ruled "plotting…" line in mono.

## 8. Process

1. Build the map screen first (logged in, BM HL, real tiles, mocked ownership).
2. Screenshot at 390×844 (phone) and 1440×900 (desktop).
3. Check it against sections 2 to 7, and fix anything that doesn't match.
4. Then the round screen, the tile sheet and the rest, checking each one against the spec the same way.
