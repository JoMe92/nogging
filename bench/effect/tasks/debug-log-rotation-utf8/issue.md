# Reading a rotated log crashes with a UnicodeDecodeError

`sessionlog` keeps a log in pieces: `session.log` is the newest, `session.log.1`,
`session.log.2` are older. After a busy day with non-English output, `read_log("session.log")`
stops with

    UnicodeDecodeError: 'utf-8' codec can't decode byte 0x80 in position 0: invalid start byte

The data on disk looks fine. Other tools open one piece at a time, so a piece must also be valid
UTF-8 on its own.

What I need:

- Reading a log (`read_log`) or a single piece (`read_piece`) must not fail on bytes that are not
  valid UTF-8, including logs that were already written this way.
- A log written from now on must have only valid UTF-8 pieces: every piece decodes as UTF-8 by
  itself, no piece is larger than `max_bytes`, nothing is lost or reordered, and the pieces joined
  in order give back exactly the text that was written, whether it was written in one call or one
  character at a time.
- Text that is only ASCII keeps rotating exactly as before (pieces filled to `max_bytes`).

Add a test for the bug under `tests/`. It has to fail on the current code, by failing an assertion
or raising in the test itself rather than by an import error, and pass with your fix.
