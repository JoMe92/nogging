// A manual clock for tests of timers: timers fire in order as `advance` moves time, and
// microtasks settle between them. Nothing sleeps.
export function manualClock(start = Date.parse('2026-12-08T12:00:00Z')) {
  let time = start;
  let next = 1;
  const pending = new Map();
  const add = (fn, delay, every) => {
    const id = { id: next++, unref() {} };
    pending.set(id.id, { at: time + delay, fn, every });
    return id;
  };
  return {
    now: () => time,
    timers: {
      setTimeout: (fn, delay) => add(fn, delay, null),
      setInterval: (fn, delay) => add(fn, delay, delay),
      clearTimeout: (id) => id && pending.delete(id.id),
      clearInterval: (id) => id && pending.delete(id.id),
    },
    pending: () => pending.size,
    async advance(ms) {
      const end = time + ms;
      for (;;) {
        await new Promise((resolve) => setImmediate(resolve));
        const due = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        const [key, timer] = due;
        time = Math.max(time, timer.at);
        if (timer.every) timer.at += timer.every;
        else pending.delete(key);
        timer.fn();
      }
      time = end;
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}
