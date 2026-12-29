# One-minute demo script and asset list (DRAFT)

No video exists and none is recorded by this task (decision D8). This is a script for a person
to follow later in an **isolated fixture**: a throwaway sample repository, background services
off, a restricted Lead, no paid provider run for the sake of the demo, no real customer repo.

**Audience:** developer evaluating Nogging. **Proof:** C1, C2, C3 and C5 at the selected tag. Any step a
person simulates must be labelled as simulated on screen.

## Script (about 60 seconds)

| Time | On screen | Voice-over (proposal) |
| --- | --- | --- |
| 0:00 | Banner and tagline | "Structure for a team of agents." |
| 0:05 | Sample app; empty search shows nothing | "A small change: show a message when a search finds nothing." |
| 0:12 | `./scripts/nogg doctor` output, then `/plan` request and the agreed criterion | "You agree what done looks like before any code is written." |
| 0:25 | `bd ready` shows one task; `./scripts/nogg session launch --role lead --bead <id>` | "One task, one owner, one worktree. The Lead is restricted by default." |
| 0:38 | `bd show <id>`, then `git log --all --fixed-strings --grep="<id>"` and test evidence | "You see the commits and checks behind the result." |
| 0:50 | A failed check, then the operator's action | "When a check fails, you decide what happens next." |
| 0:57 | Install page and pinned command | "Pin a release and keep services off." |

Use a clean fixture and capture real states from a tagged release. Keep tokens,
addresses, prompt history and usernames out of frame. Include captions and a
text transcript. A viewer must also be able to follow the written steps.

## Asset list

| Asset | Source in the repository | Use | Rights and status |
| --- | --- | --- | --- |
| Banner | `docs/brand/nogging-banner.png` | README, posts | Owner-supplied original; confirm D5 |
| Wide social card 1280×640 | `docs/brand/nogging-social-card.png` | Social preview (D4) | Owner-supplied; reviewed, clean |
| Square card 1080×1080 | `docs/brand/nogging-social-card-square.png` | Avatar, posts | Owner-supplied; reviewed, clean |
| Logo and marks | `docs/brand/nogging-logo.png`, `docs/assets/images/nogging-mark*.svg` | Anywhere brand is needed | Owner-supplied; confirm D5 |
| Five workflow diagrams including T3 | `docs/brand/guide-*.png` and [sources](../diagrams/README.md) | Development guide. Check release compatibility before reuse. | Confirm D5 |
| Historical instructional images | The four original `nogging-*.png` diagrams | Old URLs only | Retain unchanged |
| Tour screenshots | Fresh capture from the selected tag | Demo and posts | Review privacy and accuracy before use |
| Poppins webfonts | `docs/assets/fonts/` | Site type | SIL OFL 1.1, `THIRD_PARTY_NOTICES.md` |

Metadata: strip EXIF and text chunks from any new image before it enters the repository; the
two cards were checked and have none.
