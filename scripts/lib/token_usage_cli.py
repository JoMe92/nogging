"""Token usage CLI helpers. Resolve launcher dependencies through the live host."""
import datetime as dt
import json
import sys


def _fmt_tokens(metrics):
    t, u = metrics["tokens"], metrics["unknown_counters"]
    def cell(key):
        return f"{t[key]}" + ("+?" if u[key] else "")
    return cell("input_tokens"), cell("output_tokens"), cell("cache_read_tokens"), cell("cache_write_tokens")


def render_usage_report(host, doc):
    w = doc["window"]
    lines = [f"token usage {w['from']} .. {w['to']} (UTC, half-open) grouped by {doc['group_by']}"
             + (f"; filters {doc['filters']}" if doc["filters"] else "")]
    bead_view = doc["group_by"] == "bead"   # per Bead and runtime, with tokens per production line
    lines.extend(host.usage_report_module().render_bead_report(doc) if bead_view else
                 [f"{'GROUP':<26}  {'EVENTS':>6}  {'INPUT':>12}  {'OUTPUT':>10}  {'CACHE_READ':>12}  "
                  f"{'CACHE_WRITE':>11}  {'INFER_S':>8}  RUNTIME"])
    for row in [] if bead_view else doc["rows"]:
        group = row.get("bucket") or (row.get("session") or row.get("segment_id") or "-")
        inp, out, cr, cw = _fmt_tokens(row)
        runtime = "-" if row["wall_runtime_ms"] is None else f"{row['wall_runtime_ms'] // 1000}s"
        if row["runtime_quality"] and row["runtime_quality"] != ["complete"]:
            runtime += f" ({'/'.join(row['runtime_quality'])})"
        lines.append(f"{group[:26]:<26}  {row['events']:>6}  {inp:>12}  {out:>10}  {cr:>12}  {cw:>11}  "
                     f"{row['inference_duration_ms'] // 1000:>8}  {runtime}")
        if doc["group_by"] == "session":
            for name, metrics in sorted(row["by_model"].items()):
                lines.append(f"  model {name}: {metrics['events']} events, input {metrics['tokens']['input_tokens']}, "
                             f"output {metrics['tokens']['output_tokens']}")
    for entry in doc["coarse"]:
        lines.append(f"coarse {entry['interval_from']}..{entry['interval_to']}: input {entry['tokens']['input_tokens']}, "
                     f"output {entry['tokens']['output_tokens']} (not split across buckets)")
    c = doc["coverage"]
    lines.append(f"coverage: {c['events_in_window']} events; unknown model {c['unknown_model']}, task "
                 f"{c['unknown_task']}, bead {c.get('unknown_bead', 0)}, complexity {c['unknown_complexity']}; "
                 f"untimed {c['untimed_events']}")
    p, sync = doc["pending"], doc["sync"]
    lines.append(f"as of {doc['as_of']}; pending {p.get('spooled_batches', 0)} batch(es); sync {sync.get('state')}"
                 + (" (local-only)" if sync.get("local_only") else ""))
    lines.extend(f"note: {n}" for n in doc["notes"])
    lines.append("'+?' marks a sum with unknown counters")
    return "\n".join(lines)


def render_usage_session(host, doc):
    inp, out, cr, cw = _fmt_tokens(doc["totals"])
    lines = [f"session {doc['session'] or '-'} (segment {doc['segment_id']}, {doc['runtime'] or '-'})",
             f"  runtime {doc['wall_runtime_ms'] // 1000 if doc['wall_runtime_ms'] is not None else '-'}s "
             f"({doc['runtime_quality']}); inference {doc['totals']['inference_duration_ms'] // 1000}s",
             f"  tokens: input {inp}, output {out}, cache read {cr}, cache write {cw} over {doc['totals']['events']} events"]
    for name, metrics in sorted(doc["by_model"].items()):
        lines.append(f"  model {name}: {metrics['events']} events, input {metrics['tokens']['input_tokens']}, "
                     f"output {metrics['tokens']['output_tokens']}")
    for b in doc["attribution"]:
        lines.append(f"  from {b['at']}: task {b['task_id'] or '-'} change {b['change_id'] or '-'} "
                     f"complexity {b['complexity']} ({b['complexity_source']})")
    lines.extend(f"note: {n}" for n in doc["notes"])
    return "\n".join(lines)


def require_usage_sync_authority(host):
    """Remote usage sync is trusted operator/orchestrator authority only;
    restricted sessions keep collecting locally."""
    records = [r for _, r in host.session_records()]
    rec = host.calling_session_record(records)
    if rec is None:
        return host.require_host_operator(None, "remote usage operations")
    host.refuse_fenced_orchestrator(rec, "remote usage operations")
    if rec.get("role") == "orchestrator" or rec.get("floor_lifted") or rec.get("profile") == "trusted":
        return rec.get("name")
    raise RuntimeError(f"token-usage sync/import needs trusted operator or orchestrator authority; session "
                       f"{rec.get('name')} runs profile {rec.get('profile') or 'restricted'!r}, so remote sync is "
                       "refused (its usage is still collected locally by host supervision)")


def require_usage_drain_authority(host):
    """`collect --drain` drains the live store: the operator or the orchestrator
    only, refused in any other supervised session before any store access."""
    rec = host.calling_session_record([r for _, r in host.session_records()], purpose="a usage drain")
    if rec is not None and rec.get("role") != "orchestrator":
        raise RuntimeError(f"token-usage collect --drain is refused inside supervised session {rec.get('name')} "
                           f"(role {rec.get('role') or '-'}): it drains the live usage store; the operator or "
                           "the orchestrator runs it")


def usage_drain_command(host, args):
    require_usage_drain_authority(host)
    store = host.collect_store()
    def progress(imported, pending, seconds):
        print(f"drain: {imported} fact(s) imported, {pending} batch(es) pending after {seconds:.0f}s",
              file=sys.stderr, flush=True)
    before = store.size()
    report = host.usage_collection_module().Collector(store).drain_all(progress=progress)
    report.update(size_before=before, size_after=store.size())
    if args.json:
        print(json.dumps({"schema": "nogg.token-usage.drain/v1", **report}, indent=2, sort_keys=True))
    else:
        print(f"drained {report['imported']} fact(s) in {report['seconds']:.0f}s; pending "
              f"{report['spooled_batches']} batch(es), quarantined {report['quarantined_batches']}; "
              f"store {host.usage_mb(before)} -> {host.usage_mb(report['size_after'])}, "
              f"{sum(c['state'] == 'compacted' for c in report['compactions'])} compaction(s)")
        for c in report["compactions"]:
            if c["state"] == "failed":
                print(f"NOTE: a compaction failed ({c['error']}); the store is unchanged")
        if report["error"]:
            print(f"NOTE: {report['error']}; the remaining batches stay pending")
        if report["interrupted"]:
            print("NOTE: interrupted; run `nogg token-usage collect --drain` again to resume")
    if report["error"] or report["interrupted"]:
        sys.exit(1)


def load_usage_store(host, rep, store, what, loader):
    """Run a bounded store reader; a timeout or Dolt failure names the remedy."""
    try:
        return loader(store, timeout=host.usage_query_timeout())
    except rep.StoreTimeout as exc:
        raise RuntimeError(f"token-usage {what}: local Dolt query timed out after {exc.seconds:g}s reading "
                           f"{store.database}; the store may be busy (a collection or sync is running) or "
                           "large — retry, or raise token_usage_query_timeout_seconds in .nogging/config.json") from exc
    except rep.StoreUnavailable as exc:
        raise RuntimeError(f"token-usage {what}: {exc}; check that `dolt` runs (see `nogg doctor`)") from exc


def token_usage_command(host, args):
    """`nogg token-usage ...`: local consumption accounting (design 6)."""
    rep = host.usage_report_module()
    now_dt = dt.datetime.now(dt.timezone.utc)
    if args.usage_command == "collect" and args.drain:
        return usage_drain_command(host, args)
    if args.usage_command == "compact":
        store = host.collect_store()
        result = store.compact()
        if args.json:
            print(json.dumps({"schema": "nogg.token-usage.compact/v1", **result}, indent=2, sort_keys=True))
        elif result["state"] == "compacted":
            print(f"usage store compacted: {host.usage_mb(result['size_before'])} -> {host.usage_mb(result['size_after'])} "
                  f"in {result['seconds']:.1f}s")
        else:
            print(f"usage store compaction failed ({result['error']}); the store is unchanged "
                  f"at {host.usage_mb(result['size_before'])}")
        if result["state"] != "compacted":
            sys.exit(1)
        return
    if args.usage_command == "collect":
        recs = [r for _, r in host.session_records()]
        if args.session:
            recs = [r for r in recs if r.get("name") == args.session]
            if not recs:
                raise RuntimeError(f"no supervised session named {args.session!r}; see `nogg session list`")
        report = (host.collect_session_usage(recs, quiet=args.json) if recs
                  else {"sessions": {}, "spooled": 0, "imported": 0, "error": None})
        if report is None:
            raise RuntimeError("usage collection could not run; see `nogg doctor`")
        doc = {"schema": "nogg.token-usage.collect/v1", "as_of": rep.iso(now_dt), **report}
        if args.json:
            print(json.dumps(doc, indent=2, sort_keys=True))
        else:
            print(f"collected {len(report['sessions'])} session(s): {report['spooled']} new fact(s) spooled, "
                  f"{report['imported']} imported; pending {report.get('spooled_batches', 0)} batch(es), "
                  f"quarantined {report.get('quarantined_batches', 0)}")
            if report.get("error"):
                print(f"NOTE: {report['error']}; facts stay pending")
        return
    store = host.collect_store()
    if args.usage_command == "sync":
        caller = require_usage_sync_authority(host)
        host.usage_collection_module()
        import token_usage_sync
        collect = host.usage_collection_module()
        remote = args.remote or host.scfg("token_usage_remote", "origin")
        try:
            status = token_usage_sync.Sync(store, collect.Collector(store), remote=remote).run()
        except token_usage_sync.SyncRefused as exc:
            raise RuntimeError(str(exc)) from exc
        doc = {"schema": "nogg.token-usage.sync/v1", "caller": caller, **status}
        if args.json:
            print(json.dumps(doc, indent=2, sort_keys=True))
        else:
            print(f"usage sync: {status['state']}" + (f" with {status['remote']}" if status.get("remote") else "")
                  + (f" after {status['attempts']} attempt(s)" if status.get("attempts") else ""))
            for item in status.get("conflicts") or []:
                print(f"  {item['kind']} in {item['table']}: {item['count']}")
            if status.get("last_error"):
                print(f"  {status['last_error']}")
        if status["state"] != "synchronized":
            sys.exit(1)
        return
    if args.usage_command == "import":
        require_usage_sync_authority(host)   # recovery writes facts a trusted sync may later push
        meta = load_usage_store(host, rep, store, "import", rep.load_meta)
        with open(args.file) as fh:
            project, records, registry = rep.import_records(fh, meta)
        # A recovered store adopts the export's project identity.
        store.initialize(project_id=None if meta else project)
        store.register_devices(registry["devices"])
        added = 0
        for start in range(0, len(records), 200):   # bounded transactions; replay is idempotent
            chunk = records[start:start + 200]
            owners = {v["source_id"]: registry["source_owners"][v["source_id"]] for _, v in chunk
                      if v["source_id"] in registry["source_owners"]}
            added += store.append(chunk, owners or None)
        print(json.dumps({"schema": "nogg.token-usage.import/v1", "facts": len(records), "added": added})
              if args.json else f"imported {len(records)} fact(s); {added} new (identical facts are no-ops)")
        return
    if args.usage_command == "status":   # counts only: no fact payloads are loaded
        meta, counts = load_usage_store(host, rep, store, "status", rep.load_counts)
    else:
        loader = rep.load_facts
        if args.usage_command == "report":   # only the window's usage facts (design Decision 1)
            span = rep.window(args.from_, args.to, now_dt)
            loader = lambda store, timeout=None: rep.load_facts(store, timeout, span=span)
        meta, facts = load_usage_store(host, rep, store, args.usage_command, loader)
    context = dict(host.usage_context(), store="present" if meta else "absent")
    if args.usage_command == "report":
        start, end = rep.window(args.from_, args.to, now_dt)
        filters = {k: getattr(args, k) for k in rep.FILTERS}
        if args.group_by == "bead":
            context["bead_lines"] = lambda beads: rep.bead_git_lines(host.ROOT, beads, timeout=host.usage_query_timeout())
            context["bead_tests"] = lambda beads: host.testing_report_module().bead_test_changes(
                host.ROOT, beads, timeout=max(host.usage_query_timeout(), 60))
            context["stage_seconds"] = lambda beads: host.testing_report_module().stage_seconds(
                host.testing_modules()[1].read_records(host.TEST_STATE), beads)
        doc = rep.report(facts, meta, start, end, args.group_by, filters, now_dt, context)
        print(json.dumps(doc, indent=2, sort_keys=True) if args.json else render_usage_report(host, doc))
    elif args.usage_command == "session":
        doc = rep.session(facts, meta, args.id, now_dt, context)
        print(json.dumps(doc, indent=2, sort_keys=True) if args.json else render_usage_session(host, doc))
    elif args.usage_command == "export":
        if args.all:
            if args.from_ or args.to:
                raise RuntimeError("--all exports the whole store; drop --from/--to")
            start = dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)
            end = dt.datetime(9999, 1, 1, tzinfo=dt.timezone.utc)
        else:
            start, end = rep.window(args.from_, args.to, now_dt)
        registry = store.registry() if meta else {}
        for line in rep.export_lines(facts, meta, start, end, now_dt, registry):
            print(line)
    elif args.usage_command == "status":
        try:
            device = (store.root / "device-id").read_text().strip() or None
        except OSError:
            device = None
        doc = {"schema": rep.STATUS_SCHEMA, "as_of": rep.iso(now_dt), "store": context["store"],
               "store_path": str(store.database), "project_id": (meta or {}).get("project_id"),
               "schema_version": (meta or {}).get("schema_version"), "device_id": device,
               "current_facts": counts, "size_bytes": store.size(),
               "compacted_size_bytes": store.compaction_state().get("size_after"),
               "compacted_at": store.compaction_state().get("at"),
               **{k: context[k] for k in ("pending", "sync")}}
        if args.json:
            print(json.dumps(doc, indent=2, sort_keys=True))
        else:
            pending, sync = doc["pending"], doc["sync"]
            print(f"usage store: {doc['store']} ({doc['store_path']})")
            print(f"  project {doc['project_id'] or '-'}  device {device or '-'}  schema {doc['schema_version'] or '-'}")
            print("  current facts: " + ", ".join(f"{k}={v}" for k, v in counts.items()))
            print(f"  size: {host.usage_mb(doc['size_bytes'])} on disk, after last compaction "
                  + (f"{host.usage_mb(doc['compacted_size_bytes'])} ({doc['compacted_at']})"
                     if doc["compacted_size_bytes"] is not None else "never compacted"))
            print(f"  collection: last {pending['last_collection_at'] or 'never'}, last success "
                  f"{pending['last_success_at'] or 'never'}, pending {pending['spooled_batches']}"
                  + (f" (oldest {pending['oldest_pending_at']}, waiting "
                     f"{host.usage_age_text(pending['oldest_pending_age_seconds'])})"
                     if pending.get("oldest_pending_at") else "") + ", "
                  f"quarantined {pending['quarantined_batches']}"
                  + (f", error: {pending['last_error']}" if pending.get("last_error") else ""))
            print(f"  sync: {sync.get('state')}" + (f", last success {sync['last_success_at']}"
                                                    if sync.get("last_success_at") else "")
                  + (" (local-only facts; not global consumption)" if sync.get("local_only") else ""))
