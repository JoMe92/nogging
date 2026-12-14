# Product tour: one change through review

A short tour of one small change, from request to review decision, on a released
version of Nogging. It uses the same example as [Your first change](first-change.md):
a sample app that shows nothing when a search finds no match, and the request to
show "No results found". Everything here can be read without images and without
signing in. To run the example yourself, start with the [installation guide](installation.md).

## What this tour is based on

| Item | Value |
| --- | --- |
| Release | `v3.10.1`, the latest stable tag on 2026-12-12 |
| Source | tag `v3.10.1`, commit `69d8704647121aa90eb34c7fb3a8ed600911460c` |
| Sample | an empty fixture repository named `sample-shop`, created for the capture; no real project |
| Surfaces | the [Console](console.md) (released in this tag) and the `nogg` command line |
| Not covered | the Planner workspace, which is in development and is not part of this release |

Check the tag first. If a newer stable release exists, the text below still
describes the steps, but the screens may differ until the tour is recaptured
(see [Recapture the images](#recapture-the-images)).

## The tour in reading order

Each step names what you see and what you decide. The same steps, with their
expected terminal output, are in [Your first change](first-change.md); the Console
action for each is in the [Console guide](console.md).

1. **The request.** You ask for the message "No results found" when a search has
   no matches. You agree one observable criterion: a search with no matches
   displays that message. *You decide* that the criterion says what you meant.
   Console: a ticket on the [Board](console.md#board). Terminal: `nogg ticket create`.
2. **The plan.** A planner turns the request into a change with one task, "Show a
   message for an empty search", and a check for the criterion. *You decide* whether
   to release the plan; nothing runs before you do. Console:
   [Planning a ticket](console.md) and
   [Releasing a plan](console.md). Terminal: `nogg ticket plan`,
   `nogg ticket release`.
3. **The task has an owner.** A Lead Agent claims the one task and works in its
   own worktree and branch. You see the ticket move on the Board and the session
   in the [Agents](console.md#agents) page. You cannot type into the session from
   the Console; you watch it, and send guidance with `session send`.
4. **The check.** The Lead runs the check for the criterion and records the commits
   and the result on the task. You see the check outcome on the
   [ticket](console.md#ticket) and the commits behind it.
5. **A failure, and your choice.** Suppose the check fails: the test still sees an
   empty page. The task stays open, or its note names the failing check, or the
   pull request shows red checks. *You decide* not to accept, and to send the
   result back with a note ([Sending a result back](console.md);
   `nogg ticket reject`, then `nogg ticket rework`), or to tell the running Lead
   what is wrong with `./scripts/nogg session send <name> "<detail>"`. The full
   recovery is in [A check fails](first-change.md#a-check-fails).
6. **The review decision.** When the check passes you review the commits and the
   checks. *You decide* to accept or reject the result
   ([Accepting a result](console.md)). The Review section
   appears once every task of the change is closed. Accepting closes the ticket
   only: it does not sign the change's acceptance report, and agents never merge
   their own pull requests.

## The images

Three genuine states are planned for this tour. None is published yet: the images
are withheld, and the gaps are stated here rather than filled with a mock-up. A
reader loses nothing in the step list above; each image will only repeat what its
step already says.

| Image | State it will show | Console view | Status |
| --- | --- | --- | --- |
| 1 | The sample ticket on the Board with its plan ready | `#/board` | Withheld: not captured |
| 2 | The ticket view with the failing check named and the Reject and send-back choice | `#/ticket/<id>` | Withheld: not captured |
| 3 | The ticket view with passing checks and the accept or reject choice | `#/ticket/<id>` | Withheld: not captured |

**Why they are withheld.** A genuine capture needs the Console of the `v3.10.1`
release, running against a fixture repository, behind a login. The login link is
issued only to the operator at a terminal (or the Orchestration Agent), and the
capture was prepared in a supervised Lead session that may not request one. The
fixture itself installs and runs (see the recipe), but no screen could be opened
and reviewed, so no image is shown. When the operator captures the three states,
each image gets, in this page:

- a caption naming the tag, the commit and the date;
- alt text that describes the state, not the page chrome;
- one row in the review record below.

### Review record

| Image | Tag and commit | Date | Metadata stripped | Pixels reviewed by | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | not captured | | | | |
| 2 | not captured | | | | |
| 3 | not captured | | | | |

## Recapture the images

Do this on a machine where you are the operator. Use a throwaway fixture; never
capture a real repository.

1. Clone the tag and note the commit:
   `git clone --branch v3.10.1 --depth 1 https://github.com/JoMe92/nogging nogging-v3.10.1`
   then `git -C nogging-v3.10.1 rev-parse HEAD`. The commit must match the table above.
2. Make an empty fixture repository with a `develop` branch and a bare local
   `origin`, with a placeholder author name and address, not yours.
3. Give the fixture its own Beads store so it never touches a shared tracker:
   run `bd init --non-interactive -p SHOP` inside it with `HOME` pointing at an empty
   temporary directory. This uses the embedded engine; no database server is started.
4. Install the pinned release into the fixture:
   `HOME=<that directory> node nogging-v3.10.1/bin/cli.js init --no-systemd`.
   Commit the result. `./scripts/nogg doctor` should report no blocker.
5. At a terminal, as the operator, run `./scripts/nogg console login` in the
   fixture and open the link in a browser window sized 1280×800, light theme.
6. Walk steps 1 to 6 above. Create the ticket as the request, and capture the three
   states in the table. To get the failing state, use a check that genuinely fails;
   do not edit a screen.
7. Save each capture as a PNG under `docs/assets/tour/`, named `tour-1-board.png`,
   `tour-2-failed-check.png` and `tour-3-review.png`.

### Strip and review before committing

- Remove all metadata and check that none remains, for example with
  `exiftool -all= -overwrite_original <file>` and then `exiftool <file>`, which
  should list only the file's own format fields.
- View each image at full size, in dark and light areas, and look for: your
  username or home path, host name, e-mail address, token or login code, QR code,
  prompt text or history, tracking IDs and real repository names. Crop or redo the
  capture; do not blur.
- Keep each image under 300 KB, and add `loading="lazy"` to it on this page.
- Fill in the review record, with the reviewer's name or role.
- If the tag has moved on, or the build or the fixture cannot be shown to be
  clean, withhold the affected image and say so in the table above.

## Next

[Install Nogging](installation.md), then follow [Your first change](first-change.md).
