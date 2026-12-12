# Rollback checklist (DRAFT)

Use after the owner has made a live change from this kit. Each row says what to note **before**
the change so it can be undone. Nothing here was run.

| Live change | Record before | Undo |
| --- | --- | --- |
| About line (D1) | Current text, copied verbatim from `gh repo view JoMe92/nogging --json description` into the owner's own notes | Settings → General → About → paste the old text |
| Homepage (D2) | Current URL | Same dialog; paste the old URL |
| Topics (D3) | The full current topic list (see `github-profile.md`) | Same dialog; re-add removed topics, remove added ones |
| Social preview (D4) | Cannot be read through the API: download the current image from Settings → General → Social preview (if one is set) and note it | Upload the saved image, or remove the custom image to return to GitHub's generated card |
| Private vulnerability reporting (D6) | Setting was `disabled` on 2026-12-12 | Settings → Code security → Private vulnerability reporting → disable; but then also restore the `SECURITY.md` wording so it does not promise a route that is off |
| Release or announcement (D7) | URL of what was posted | Edit or delete the post or release notes. Deleting a release does not delete its tag; a published tag is never moved or deleted as part of this kit |
| Discussions post | URL | Edit, close or delete the post |
| Repository files from this kit | Git commit | `git revert` the commit; the folder is self-contained |

If a published claim turns out wrong: edit the post to correct it first, note the correction
and date in the release notes, then re-run the claims check (`README.md`, Proof base) before
any further announcement.

Sign-off for any step above stays with the owner and is not recorded in this kit.
