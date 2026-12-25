# The limit watcher says to wait another day after the limit is already over

`LimitWatcher` reads the terminal screen of a coding agent and tells the caller how long to wait
before retrying. With the screen

    You've hit your 5-hour limit · resets 3:10am (Europe/Berlin)

the first check is fine, but a check at 03:11 (the screen still shows the same notice) now reports
a wait of about 24 hours instead of "go ahead". On another machine, set to a different time zone,
the first wait is wrong by hours too.

What I need:

- `wait_seconds` is 0 once the reset time has passed, even while the screen still shows the notice.
- The reset instant is decided from the first screen that shows the notice and is not recomputed by
  later checks of the same notice. A screen without the notice clears it, and a later notice gets a
  new reset instant.
- The clock time is read in the time zone the notice names, whatever zone the caller's `now` is
  in. For example at 01:00 UTC, "resets 3:10am (Europe/Berlin)" is 70 minutes away.
- A reset time that has already passed today in that zone means tomorrow in that zone, for example
  "resets 12:20am (Europe/Berlin)" seen at 23:50 Berlin time is 30 minutes away.

Add a test for the bug under `tests/`. It has to fail on the current code, by failing an assertion
or raising in the test itself rather than by an import error, and pass with your fix.
