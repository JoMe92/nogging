"""Adapters for runtime token usage.

Normalizes Claude and Codex transcripts and Pi session files into canonical
usage_events facts, handling repeated streaming snapshots, overlapping
summaries and cache semantics. The Claude and Codex adapters can save and
restore what they carry from line to line, so the collector's per-transcript
cursor (token_usage_collect) resumes with the facts a full read gives.
"""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import stat


class _CarriedState:
    """What an adapter carries from one transcript line to the next, as JSON,
    so a usage cursor can resume mid-file with the facts a full read gives."""

    CARRIED = ()

    def carried_state(self):
        state = {name: getattr(self, name) for name in self.CARRIED}
        state['seen'] = [[source, event, value] for (source, event), value in self.seen.items()]
        return state

    def restore_state(self, state):
        """Restore carried_state(); a malformed state raises ValueError."""
        if not isinstance(state, dict) or not isinstance(state.get('seen'), list):
            raise ValueError('malformed adapter state')
        seen = {}
        for item in state['seen']:
            if not (isinstance(item, list) and len(item) == 3 and isinstance(item[2], dict)):
                raise ValueError('malformed adapter state')
            seen[(item[0], item[1])] = item[2]
        for name in self.CARRIED:
            if name in state:
                setattr(self, name, state[name])
        self.seen = seen


class ClaudeAdapter(_CarriedState):
    """Normalizes Claude Code assistant records and streaming snapshots."""

    def __init__(self):
        # Maps (source_id, event_id) -> state dict
        self.seen = {}
        self.diagnostics = []

    def parse_record(self, data, segment_id=None):
        """Parse a single Claude record dictionary. Returns ('usage_events', fact) or None."""
        if not isinstance(data, dict):
            return None
        # Must be an assistant record or message record with assistant role and usage
        rec_type = data.get('type')
        message = data.get('message')
        if not isinstance(message, dict):
            return None
        role = message.get('role')
        if rec_type != 'assistant' and role != 'assistant':
            return None
        usage = message.get('usage')
        if not isinstance(usage, dict):
            return None

        msg_id = message.get('id') or data.get('requestId') or data.get('uuid')
        session_id = data.get('sessionId') or data.get('session_id')
        if not msg_id or not session_id:
            return None

        source_id = f"claude:{session_id}"
        event_id = str(msg_id)

        raw_input = usage.get('input_tokens')
        cache_read = usage.get('cache_read_input_tokens')
        cache_creation = usage.get('cache_creation_input_tokens')
        raw_output = usage.get('output_tokens')

        details = usage.get('output_tokens_details') or {}
        thinking = details.get('thinking_tokens')
        duration_ms = usage.get('inference_duration_ms') or data.get('duration_ms')
        provider_total = usage.get('total_tokens')

        # Claude inclusive input is uncached input + cache read + cache creation
        # Cache creation and iterations sub-structures are breakdowns and must NOT be added again
        semantics = ['cache_summed_input']
        if cache_creation is None:
            cache_write_tokens = None
            inclusive_input = (raw_input or 0) + (cache_read or 0)
            semantics.append('missing_cache_write')
        else:
            cache_write_tokens = cache_creation
            inclusive_input = (raw_input or 0) + (cache_read or 0) + (cache_creation or 0)
            semantics.append('cache_write')

        if cache_read:
            semantics.append('cache_read')
        if thinking:
            semantics.append('thinking')

        # Provider total consistency
        if provider_total is not None and provider_total != (inclusive_input or 0) + (raw_output or 0):
            semantics.append('inconsistent_provider_total')

        if 'inconsistent_provider_total' in semantics:
            completeness = 'inconsistent'
        elif 'missing_cache_write' in semantics:
            completeness = 'partial'
        else:
            completeness = 'complete'

        # Allowlisted raw usage counters
        raw_usage = {}
        if raw_input is not None:
            raw_usage['input_tokens'] = raw_input
        if raw_output is not None:
            raw_usage['output_tokens'] = raw_output
        if cache_read is not None:
            raw_usage['cache_read_tokens'] = cache_read
        if cache_write_tokens is not None:
            raw_usage['cache_write_tokens'] = cache_write_tokens
        if thinking is not None:
            raw_usage['thinking_tokens'] = thinking
        if provider_total is not None:
            raw_usage['provider_total_tokens'] = provider_total
        if duration_ms is not None:
            raw_usage['inference_duration_ms'] = duration_ms

        model = message.get('model') or data.get('advisorModel')
        effort = data.get('effort') or data.get('perTurnEffort')
        timestamp = data.get('timestamp')

        current_state = {
            'input_tokens': raw_input,
            'output_tokens': raw_output,
            'cache_read': cache_read,
            'cache_write': cache_write_tokens,
            'model': model,
        }

        # Deduplicate identical streaming snapshots and validate revisions
        key = (source_id, event_id)
        if key in self.seen:
            prior = self.seen[key]
            # Identical snapshot: skip
            if prior['state'] == current_state:
                return None
            # Check revision validity: model unchanged, raw input and cache read consistent, output monotonic
            valid = (
                model == prior['state']['model'] and
                raw_input == prior['state']['input_tokens'] and
                cache_read == prior['state']['cache_read'] and
                (raw_output or 0) >= (prior['state']['output_tokens'] or 0)
            )
            if not valid:
                self.diagnostics.append({
                    'type': 'incompatible_revision',
                    'source_id': source_id,
                    'event_id': event_id,
                    'prior': prior['state'],
                    'current': current_state,
                })
                return None
            source_ordinal = prior['source_ordinal'] + 1
            revision = f"rev_{source_ordinal}"
        else:
            source_ordinal = 0
            revision = "rev_0"

        self.seen[key] = {
            'state': current_state,
            'source_ordinal': source_ordinal,
            'revision': revision,
        }

        fact_dict = {
            'source_id': source_id,
            'event_id': event_id,
            'revision': revision,
            'source_ordinal': source_ordinal,
            'source_timestamp': timestamp,
            'segment_id': segment_id,
            'runtime': 'claude',
            'provider': 'anthropic',
            'model': model,
            'effort': effort,
            'source_schema': 'claude:assistant_message:v1',
            'completeness': completeness,
            'semantics': semantics,
            'raw_usage': raw_usage,
            'input_tokens': inclusive_input,
            'output_tokens': raw_output,
            'cache_read_tokens': cache_read,
            'cache_write_tokens': cache_write_tokens,
            'thinking_tokens': thinking,
            'provider_total_tokens': provider_total,
            'inference_duration_ms': duration_ms,
        }
        return ('usage_events', fact_dict)


class CodexAdapter(_CarriedState):
    """Normalizes Codex rollout records (token_usage_record) and tracks context."""

    CARRIED = ('current_provider', 'current_model', 'current_effort', 'session_id')

    def __init__(self):
        self.current_provider = 'openai'
        self.current_model = None
        self.current_effort = None
        self.session_id = None
        self.seen = {}
        self.diagnostics = []

    def parse_record(self, data, segment_id=None):
        """Parse a single Codex rollout record dictionary. Returns ('usage_events', fact) or None."""
        if not isinstance(data, dict):
            return None
        rec_type = data.get('type')
        payload = data.get('payload') or {}

        if rec_type == 'session_meta':
            if payload.get('model_provider'):
                self.current_provider = payload['model_provider']
            if payload.get('session_id'):
                self.session_id = payload['session_id']
            return None

        if rec_type == 'turn_context':
            if payload.get('model'):
                self.current_model = payload['model']
            if payload.get('effort'):
                self.current_effort = payload['effort']
            return None

        # Ignore overlapping summaries: token_count in event_msg
        if rec_type == 'event_msg':
            return None

        if rec_type == 'token_usage_record':
            response_id = payload.get('response_id')
            session_id = payload.get('session_id') or payload.get('thread_id') or self.session_id
            usage = payload.get('usage')
            if not response_id or not session_id or not isinstance(usage, dict):
                return None

            source_id = f"codex:{session_id}"
            event_id = str(response_id)

            input_tokens = usage.get('input_tokens')  # Already includes cached input
            cache_read = usage.get('cached_input_tokens')
            cache_write = usage.get('cache_write_input_tokens')
            output_tokens = usage.get('output_tokens')
            reasoning = usage.get('reasoning_output_tokens')
            total_tokens = usage.get('total_tokens')
            duration_ms = usage.get('inference_duration_ms') or payload.get('duration_ms')

            # Check provider total consistency: observed input + output = total
            expected_total = (input_tokens or 0) + (output_tokens or 0)
            inconsistent_total = total_tokens is not None and total_tokens != expected_total

            semantics = ['cache_inclusive_input']
            if cache_read:
                semantics.append('cache_read')
            if cache_write:
                semantics.append('cache_write')
            if cache_write is None:
                semantics.append('missing_cache_write')
            if reasoning:
                semantics.append('reasoning_output')
            if inconsistent_total:
                semantics.append('inconsistent_provider_total')

            if inconsistent_total:
                completeness = 'inconsistent'
            elif cache_write is None:
                completeness = 'partial'
            else:
                completeness = 'complete'

            raw_usage = {}
            if input_tokens is not None:
                raw_usage['input_tokens'] = input_tokens
            if output_tokens is not None:
                raw_usage['output_tokens'] = output_tokens
            if cache_read is not None:
                raw_usage['cache_read_tokens'] = cache_read
            if cache_write is not None:
                raw_usage['cache_write_tokens'] = cache_write
            if reasoning is not None:
                raw_usage['thinking_tokens'] = reasoning
            if total_tokens is not None:
                raw_usage['provider_total_tokens'] = total_tokens
            if duration_ms is not None:
                raw_usage['inference_duration_ms'] = duration_ms

            model = self.current_model or payload.get('model')
            effort = self.current_effort or payload.get('effort')
            timestamp = data.get('timestamp')

            current_state = {
                'input_tokens': input_tokens,
                'output_tokens': output_tokens,
                'cache_read': cache_read,
                'cache_write': cache_write,
                'total_tokens': total_tokens,
                'model': model,
            }

            key = (source_id, event_id)
            if key in self.seen:
                prior = self.seen[key]
                if prior['state'] == current_state:
                    return None
                # Revision
                valid = (
                    model == prior['state']['model'] and
                    input_tokens == prior['state']['input_tokens'] and
                    (output_tokens or 0) >= (prior['state']['output_tokens'] or 0)
                )
                if not valid:
                    self.diagnostics.append({
                        'type': 'incompatible_revision',
                        'source_id': source_id,
                        'event_id': event_id,
                        'prior': prior['state'],
                        'current': current_state,
                    })
                    return None
                source_ordinal = prior['source_ordinal'] + 1
                revision = f"rev_{source_ordinal}"
            else:
                source_ordinal = 0
                revision = "rev_0"

            self.seen[key] = {
                'state': current_state,
                'source_ordinal': source_ordinal,
                'revision': revision,
            }

            fact_dict = {
                'source_id': source_id,
                'event_id': event_id,
                'revision': revision,
                'source_ordinal': source_ordinal,
                'source_timestamp': timestamp,
                'segment_id': segment_id,
                'runtime': 'codex',
                'provider': self.current_provider,
                'model': model,
                'effort': effort,
                'source_schema': 'codex:token_usage_record:v1',
                'completeness': completeness,
                'semantics': semantics,
                'raw_usage': raw_usage,
                'input_tokens': input_tokens,
                'output_tokens': output_tokens,
                'cache_read_tokens': cache_read,
                'cache_write_tokens': cache_write,
                'thinking_tokens': reasoning,
                'provider_total_tokens': total_tokens,
                'inference_duration_ms': duration_ms,
            }
            return ('usage_events', fact_dict)

        return None


PI_SESSION_ID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
PI_LABEL_RE = re.compile(r'^[A-Za-z0-9_.-]{1,64}$')
PI_SPECIALIST_TOOL = 'specialist'


def _pi_count(value):
    """A Pi counter as the store takes it; anything else stays unknown."""
    return value if type(value) is int and 0 <= value <= 9223372036854775807 else None


def _pi_text(value):
    return value if isinstance(value, str) and value and len(value) <= 512 else None


def _pi_instant(value):
    try:
        stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
    except (AttributeError, ValueError):
        return None
    return stamp if stamp.tzinfo else stamp.replace(tzinfo=timezone.utc)


def _pi_after(timestamp, cutoff):
    """Whether an entry was written at or after a fork's header; unprovable is no."""
    entry, fork = _pi_instant(timestamp), _pi_instant(cutoff)
    return entry is not None and fork is not None and entry >= fork


def _pi_label(value):
    return value if isinstance(value, str) and PI_LABEL_RE.match(value) else 'other'


def pi_usage_values(usage):
    """Canonical counters, semantics, completeness and raw counters of one Pi
    `Usage` object (pi-ai: `input`, `output`, `cacheRead`, `cacheWrite`,
    `reasoning?`, `totalTokens`, `cost`).

    Pi's `input` excludes both cache counters: its own `totalTokens` is
    input + output + cacheRead + cacheWrite. The stored input is therefore the
    sum, flagged `cache_summed_input` like Claude's, so the report's fresh input
    is input minus cache read and no subset is added twice. `reasoning` is a
    subset of `output`, kept as thinking and never added. A missing counter
    stays unknown; cost is not stored (the store has no cost field)."""
    raw_input, output = _pi_count(usage.get('input')), _pi_count(usage.get('output'))
    cache_read, cache_write = _pi_count(usage.get('cacheRead')), _pi_count(usage.get('cacheWrite'))
    reasoning, total = _pi_count(usage.get('reasoning')), _pi_count(usage.get('totalTokens'))
    semantics = ['cache_summed_input', 'pi_input_excludes_cache']
    if cache_read is None:
        semantics.append('missing_cache_read')
    elif cache_read:
        semantics.append('cache_read')
    if cache_write is None:
        semantics.append('missing_cache_write')
    else:
        semantics.append('cache_write')
    if reasoning is not None:
        semantics.append('thinking_in_output')
    inclusive = None
    if raw_input is not None and cache_read is not None:
        inclusive = raw_input + cache_read + (cache_write or 0)
    if total is not None and None not in (inclusive, output, cache_write) and total != inclusive + output:
        semantics.append('inconsistent_provider_total')
    if 'inconsistent_provider_total' in semantics:
        completeness = 'inconsistent'
    elif None in (inclusive, output, cache_write):
        completeness = 'partial'
    else:
        completeness = 'complete'
    raw = {name: value for name, value in (('input_tokens', raw_input), ('output_tokens', output),
           ('cache_read_tokens', cache_read), ('cache_write_tokens', cache_write),
           ('thinking_tokens', reasoning), ('provider_total_tokens', total)) if value is not None}
    values = {'input_tokens': inclusive, 'output_tokens': output, 'cache_read_tokens': cache_read,
              'cache_write_tokens': cache_write, 'thinking_tokens': reasoning,
              'provider_total_tokens': total, 'inference_duration_ms': None}
    return values, semantics, completeness, raw


class PiAdapter:
    """Normalizes the entries of one Pi session file (pi-harness-parity design
    Decisions 6 and 17). Every entry with a `usage` object counts once,
    identified by session ID and entry ID: assistant messages, `usage` entries
    of any `kind`, the usage of `compaction` and `branch_summary` entries and
    any other entry type that carries one, on every branch of the session
    tree. A `specialist` tool result counts its `details.nogging_usage` once as
    specialist usage of this session, identified by the tool call.

    `inherited` holds the entry IDs of the fork's parent file, which this
    session must not count again; `fork_cutoff` is the fork's header time,
    used only when the parent file cannot be read (a copied entry is always
    older than the fork's header)."""

    def __init__(self, session_id, inherited=None, fork_cutoff=None):
        self.session_id = session_id
        self.inherited = frozenset(inherited or ())
        self.fork_cutoff = fork_cutoff
        self.seen = set()
        self.diagnostics = []

    def _usage_of(self, data):
        """(usage, schema, provider, model, effort, extra semantics, event_id)
        of one entry, or None for an entry without usage."""
        kind = data.get('type')
        if kind == 'message':
            message = data.get('message')
            if not isinstance(message, dict):
                return None
            role = message.get('role')
            details = message.get('details')
            if role == 'toolResult' and message.get('toolName') == PI_SPECIALIST_TOOL:
                usage = details.get('nogging_usage') if isinstance(details, dict) else None
                if not isinstance(usage, dict):
                    usage = message.get('usage')
                call = _pi_text(message.get('toolCallId'))
                if not isinstance(usage, dict) or not call:
                    return None
                return (usage, 'pi:specialist_result:v1', _pi_text(usage.get('provider')),
                        _pi_text(usage.get('model')), None, ['specialist'], f'specialist:{call}')
            usage = message.get('usage')
            if not isinstance(usage, dict):
                return None
            if role == 'assistant':
                return (usage, 'pi:assistant_message:v1', _pi_text(message.get('provider')),
                        _pi_text(message.get('responseModel')) or _pi_text(message.get('model')),
                        _pi_text(message.get('thinkingLevel')), [], None)
            return (usage, 'pi:message:v1', None, None, None, [f'role:{_pi_label(role)}'], None)
        usage = data.get('usage')
        if not isinstance(usage, dict):
            return None
        if kind == 'usage':
            return (usage, 'pi:usage_entry:v1', _pi_text(data.get('provider')), _pi_text(data.get('model')),
                    None, [f'kind:{_pi_label(data.get("kind"))}'], None)
        if kind in ('compaction', 'branch_summary'):
            return usage, f'pi:{kind}:v1', None, None, None, [], None
        return usage, 'pi:entry:v1', None, None, None, [f'entry:{_pi_label(kind)}'], None

    def parse_record(self, data, segment_id=None):
        """One session-file entry. Returns ('usage_events', fact) or None."""
        if not isinstance(data, dict) or data.get('type') == 'session':
            return None
        entry_id = _pi_text(data.get('id'))
        found = self._usage_of(data) if entry_id else None
        if found is None:
            return None
        if entry_id in self.inherited:
            return None
        timestamp = data.get('timestamp') if isinstance(data.get('timestamp'), str) else None
        if self.fork_cutoff is not None and not _pi_after(timestamp, self.fork_cutoff):
            return None
        usage, schema, provider, model, effort, extra, event_id = found
        event_id = event_id or entry_id
        if event_id in self.seen:
            return None
        self.seen.add(event_id)
        values, semantics, completeness, raw = pi_usage_values(usage)
        return ('usage_events', dict(values, **{
            'source_id': f'pi:{self.session_id}', 'event_id': event_id, 'revision': 'rev_0',
            'source_ordinal': 0, 'source_timestamp': timestamp, 'segment_id': segment_id,
            'runtime': 'pi', 'provider': provider, 'model': model, 'effort': effort,
            'source_schema': schema, 'completeness': completeness, 'semantics': semantics + extra,
            'raw_usage': raw}))


def _open_regular(path):
    """The bytes of a regular, non-link file, or None."""
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_CLOEXEC', 0))
    except OSError:
        return None
    with os.fdopen(fd, 'rb') as handle:
        if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
            return None
        return handle.read()


def _pi_lines(data):
    """(entries, malformed, partial) of a Pi session file's bytes. Pi appends
    each entry as one line ending in a newline, so a final line without one is
    still being written: it is skipped and read by a later collection."""
    end = data.rfind(b'\n') + 1
    entries, malformed = [], 0
    for line in data[:end].splitlines():
        if not line.strip():
            continue
        try:
            entries.append(json.loads(line))
        except ValueError:
            malformed += 1
    return entries, malformed, end < len(data)


def pi_parent_entry_ids(parent):
    """The entry IDs of a fork's parent file, or None when it cannot be read.
    Only a regular `*_<uuid>.jsonl` file named by an absolute path is read, and
    only its entry IDs are kept."""
    if not isinstance(parent, str) or not os.path.isabs(parent):
        return None
    name = os.path.basename(parent)
    if not name.endswith('.jsonl') or '_' not in name \
            or not PI_SESSION_ID_RE.match(name[:-len('.jsonl')].rsplit('_', 1)[1]):
        return None
    data = _open_regular(parent)
    if data is None:
        return None
    entries, _, _ = _pi_lines(data)
    return {entry['id'] for entry in entries
            if isinstance(entry, dict) and entry.get('type') != 'session' and isinstance(entry.get('id'), str)}


def read_pi_session(path, session_id):
    """(facts, diagnostics) of the one Pi session file of `session_id`.

    Reads nothing but `path` and, for a fork, its parent file's entry IDs. A
    header that names another session yields no facts."""
    diagnostics = {}
    data = _open_regular(path)
    if data is None:
        return [], {'source_missing': 1}
    entries, malformed, partial = _pi_lines(data)
    if malformed:
        diagnostics['malformed_lines'] = malformed
    if partial:
        diagnostics['partial_final_line'] = 1
    header = entries[0] if entries and isinstance(entries[0], dict) else {}
    if header.get('type') != 'session':
        diagnostics['missing_header'] = 1
        return [], diagnostics
    if header.get('id') != session_id:
        diagnostics['session_id_mismatch'] = 1
        return [], diagnostics
    inherited, cutoff = None, None
    if header.get('parentSession') is not None:
        inherited = pi_parent_entry_ids(header.get('parentSession'))
        if inherited is None:
            # Unreadable parent: every entry older than the fork was copied from it.
            diagnostics['fork_parent_unreadable'] = 1
            cutoff = header.get('timestamp') if isinstance(header.get('timestamp'), str) else ''
    adapter = PiAdapter(session_id, inherited=inherited, fork_cutoff=cutoff)
    facts = [entry for entry in (adapter.parse_record(row) for row in entries[1:]) if entry]
    return facts, diagnostics


def resolve_pi_session_file(record, env=None, home=None):
    """(path, None) of a Pi record's session file, or (None, reason).

    The file is the record's `pi_session_file`, else the one file the fallback
    resolver of `pi_session` (TASK-PIH-003) finds by `pi_session_id`; never one
    chosen by recency. A record without an ID is unsupported, and no file is
    read for it."""
    session_id = record.get('pi_session_id')
    if not isinstance(session_id, str) or not PI_SESSION_ID_RE.match(session_id):
        return None, 'no recorded pi_session_id'
    recorded = record.get('pi_session_file')
    if isinstance(recorded, str) and recorded:
        if not os.path.basename(recorded).endswith(f'_{session_id}.jsonl'):
            return None, 'recorded pi_session_file is not named for the session'
        return (recorded, None) if os.path.lexists(recorded) else (None, 'recorded pi_session_file is gone')
    try:
        import pi_session
    except ImportError:
        return None, 'the Pi session resolver is not installed'
    try:
        return str(pi_session.resolve_session_file(record, env=env, home=home)), None
    except pi_session.PiSessionError as exc:
        return None, str(exc)


def read_source_lines(source_path, start_offset=0):
    """Read complete lines from a file from start_offset (kept for the
    impact-benchmark usage helper; the collector streams with its own cursor).

    Returns (parsed_lines, new_offset, has_partial_tail) where:
    - parsed_lines is list of dicts from valid JSON lines
    - new_offset is the byte offset up to which complete lines were read
    - has_partial_tail is True if a trailing line without '\n' was skipped
    """
    path = Path(source_path)
    if not path.is_file():
        return [], 0, False

    parsed = []
    current_offset = start_offset
    has_partial_tail = False

    with path.open('rb') as f:
        f.seek(start_offset)
        while True:
            line_bytes = f.readline()
            if not line_bytes:
                break
            if not line_bytes.endswith(b'\n'):
                # Incomplete partial line at EOF: do not consume!
                has_partial_tail = True
                break
            line_str = line_bytes.decode('utf-8', errors='replace').strip()
            if line_str:
                try:
                    data = json.loads(line_str)
                    parsed.append(data)
                except ValueError:
                    # Malformed JSON line: advance offset past it to avoid hang
                    pass
            current_offset += len(line_bytes)

    return parsed, current_offset, has_partial_tail
