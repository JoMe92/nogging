# GitHub profile proposals (DRAFT, nothing applied)

All items are **proposals** for the owner. Audience for the About line, topics and card: a
developer who lands on the repository or a search result and decides in seconds whether Nogging
is for them. Proof: claims C1-C6 in `README.md`. Live values were read on 2026-12-12 with
read-only `gh repo view`.

## About line (decision D1)

Snapshot from 2026-12-12

> Structure for a team of agents: role boundaries, planning and Git-evidenced execution for Claude Code, Codex, Pi and Antigravity, built on OpenSpec and Beads.

Issue: names Antigravity without "experimental" (C4), and "Git-evidenced execution" is jargon
for a first-time visitor.

Proposal A (outcome first, 141 characters, GitHub allows 350):

> Plan a change with a coding agent, give each task an owner, and review the commits and checks behind it. For Claude Code, Codex and Pi.

Proposal B (keeps the brand tagline, 149 characters):

> Structure for a team of agents: plan with OpenSpec, track tasks as Beads, review the Git evidence. Claude Code, Codex, Pi; Antigravity experimental.

Recommendation: B. It keeps the tagline the site and README use, is accurate for C2 and C4, and
needs no new claim. Proof: README introduction (tagged), `docs/compatibility.md#agent-integrations`.

## Homepage (decision D2)

Snapshot from 2026-12-12 — `https://jome92.github.io/nogging/` (HTTP 200 on 2026-12-12). Recommendation: keep.
Revisit only if the landing page changes path (TASK-NPG-004 keeps the pipeline).

## Topics (decision D3)

Snapshot from 2026-12-12 (20 topics) — `agentic-development`, `ai-agents`, `beads`, `developer-tools`,
`openspec`, `agentic-coding`, `ai-coding`, `claude-code`, `cli`, `codex`, `coding-agents`,
`devtools`, `git`, `llm`, `multi-agent`, `openai-codex`, `orchestration`,
`software-engineering`, `spec-driven-development`, `workflow-automation`.

Recommendation: **keep them all**; the set already covers every audience term and is at the
limit, so any addition needs a removal. Optional swap, only if the owner wants room:
`devtools` (duplicates `developer-tools`) and `openai-codex` (duplicates `codex`). No candidate
replacement was checked against GitHub's topic popularity, so none is recommended. Do not add
`antigravity`: experimental (C4). The older five-topic list in `docs/public-cutover.md` is
superseded by that snapshot.

## Social preview card (decisions D4, D5)

GitHub's repository Settings take a social preview image; its current value is **not readable
through the API**, so what is set today is unknown. Candidate: `docs/brand/nogging-social-card.png`.

Checked 2026-12-12 on the real files:

| Check | `nogging-social-card.png` | `nogging-social-card-square.png` |
| --- | --- | --- |
| Size | 1280 × 640, RGB PNG, 18 KB | 1080 × 1080, RGB PNG, 75 KB |
| GitHub guidance (1280 × 640 recommended, under 1 MB) | meets it | not a preview format; for avatars and posts |
| Embedded metadata | none (only IHDR, IDAT, IEND chunks) | none (IHDR, IDAT, IEND) |
| Pixels reviewed | wordmark, logo mark, tagline "STRUCTURE FOR A TEAM OF AGENTS."; no names, addresses, QR codes or screenshots | same content, larger |
| Legibility | tagline is small (roughly 11 px high at full size, estimated by eye) and will not read in a feed thumbnail; wordmark does | tagline reads |
| Safe margins | content centred, wide margins; survives a 2:1 crop | n/a |

Verdict: usable as is; no regenerated image is proposed. If the owner wants a readable tagline
in thumbnails, that is a **brand decision** (new owner-supplied artwork), not part of this kit.

Alt text proposals:

- Short (for a post): `Nogging logo of crossed green and dark bars above the word "nogging" and the tagline "Structure for a team of agents."`
- Long (for a page that needs it): `Nogging social card on a pale background. Above, an abstract mark of five vertical bars in dark and sage green crossed by three slanted light-green bars, like a tally. Below, the lowercase wordmark "nogging" in bold dark green, and under it in small capitals the tagline "Structure for a team of agents."`

## Rights (decision D5)

The repository carries the logo, banner and cards as owner-supplied originals with no stated
licence for the artwork itself (the code is ISC; Poppins, used on the site, is OFL 1.1 in
`THIRD_PARTY_NOTICES.md`). The owner confirms authorship and permitted reuse before an upload
or a post. No third-party imagery is used.
