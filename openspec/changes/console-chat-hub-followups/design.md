# Design: Console chat hub follow-ups

Checked against `develop` at b3d901bd. Seven small slices, no new surface.

## Decision 1: Defer signals in the process, do not block them

A blocked signal mask survives `exec`, so `systemctl` and every other child of the restart starts with
SIGTERM and SIGINT blocked. The window is kept by installing handlers that note the signal and
re-deliver it after the window, then restoring the earlier handlers. Handlers reset on `exec`, so
children start normal.

## Decision 2: The browser sees fixed words only

nogg's `restart_error` and `rows_error` are free text that can name host paths and unit names. The
Console already maps refusals to fixed German reasons. It maps these two the same way: the answer
carries a yes/no for each, and a restart that failed after the choice was recorded says so in the
outcome text. The route's GET read drops the text of the table error and keeps `default` choosable.
One test enumerates every refusal reason against a sample of nogg's text.

## Decision 3: Reads tidy at a bounded pace, never serve the expired

`readOwn` calls the full tidy. A read now tidies at most once per minute (uploads and sends still tidy
every time, as the caps need). Between tidies a sent image older than its 14 days is refused by its own
age check, so the throttle never extends a life. A read still never extends an image's life.

## Decision 4: Index hygiene

A tidy removes `.index-*.tmp` files older than a minute (a crash between create and rename leaves
them). A failed index save is reported once per failure streak through the server's existing error
logger, with no id, path or image data; the in-memory state stays as it is.

## Decision 5: A stop clears the worktree copies

`nogg session stop` is the one existing path that ends a session before its worktree goes. After the
record is terminal it removes, in the session's own recorded worktree, regular files named like a
stored image directly in `.nogging/chat-images/`, opened without following links, only when the
directory is one of this repository's worktrees. Any failure is ignored: it never fails or delays the
stop. The folder and its ignore file stay. A resumed session reads no old copy; the PO sends the image
again. A session that ends by itself keeps its copies until the next delivery or the worktree's
cleanup, which removes them with the worktree.

## Decision 6: Selected states fill

A chosen entry gets the same fill and border as the "+" sheet's chosen chip (`--selected-bg`,
`--selected-border`, bold), not the hover tint, and no box shadow (the layout scan refuses it). The
audit covered every sheet, tab and toggle in `console/web`: the "+" sheet is fixed, the ticket tabs
underline, the roadmap rows have a 2 px border, the interview mode buttons use the primary variant.

## Decision 7: Follow scroll honours reduced motion

The follow scroll asks the browser for `prefers-reduced-motion` at the moment it scrolls and uses an
instant position when it is set.
