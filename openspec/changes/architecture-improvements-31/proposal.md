# Console reader frame boundary

## Why

The Console's large Nogging client combines process lifecycle, chat reads, writes and incremental reader framing. A small isolated framing boundary makes the chat hub's read path easier to review without changing behavior.

## What changes

Extract the reader response frame decoder from `console/server/nogg-client.js` into a separate pure module. Preserve every observable response, fallback and security boundary, and ship the module in installed packages. No features or changes to dispatch, loops, session wake or Antigravity are planned.
