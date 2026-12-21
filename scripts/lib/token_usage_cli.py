"""Token usage CLI helpers. Resolve launcher dependencies through the live host."""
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
