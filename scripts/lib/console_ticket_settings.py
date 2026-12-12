"""`nogg ticket settings`: a model or effort change for one tier and harness becomes one tracked
settings Bead, and, when asked, one Lead starts on it within the cap (change
console-settings-and-polish, design Decision 3).

Pure decisions with every fact and effect passed in: the requested fields, the project's current
`tier_overrides`, the tiers and the effort set of each agent, the open settings Beads, the session
records, the Console settings, how the call was let through (`operator` or `grant`) and the clock.
The effects are one `bd create`, one note, one `session launch` and one `session kickoff`. The
module has no dependency on scripts/nogg; `scripts/nogg` holds only the wiring.

Nothing here writes `.nogging/config.json`, the model table, Git or `docs/acceptance/`: the change
lands only through the Lead's pull request. The Bead names `console` or `operator` as its origin,
never a person. The field rules are the `tier_overrides` rules of TASK-CSP-001 (tier_overrides.py).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from typing import Any, Callable, Iterable, Mapping

import console_ticket as ct
from console_ticket_board import check_key
from console_ticket_grants import BEAD_ID, GateRefused
import tier_overrides as rules

# The agents a settings request may name. `tier_overrides` also accepts Pi (pi-harness-parity
# Decision 5), but a Pi settings request is a follow-up, so the Console refuses it by name.
REQUEST_AGENTS = ("claude", "codex")

SETTINGS_LABEL = "nogg:settings"
SETTINGS_KEY = "nogg_settings"
# A value of `table` removes that key from the project's override: the table's value is used again.
TABLE = "table"
FIELDS = ("tier", "agent", "model", "effort")
ORIGIN = {"grant": "console", "operator": "operator"}


class Refused(GateRefused):
    """A refusal of `nogg ticket settings` with an error code of docs/commands.md."""


@dataclass(frozen=True)
class SettingsRequest:
    """One validated request: `model` and `effort` are a value, `table` or None (not changed)."""
    tier: str
    agent: str
    model: str | None
    effort: str | None
    start_lead: bool = False

    @property
    def key(self) -> str:
        return f"tier_overrides.{self.tier}.{self.agent}"

    def mark(self) -> dict[str, Any]:
        """The `nogg_settings` metadata of the request's Bead."""
        return {"tier": self.tier, "agent": self.agent, "model": self.model, "effort": self.effort}


@dataclass
class SettingsFacts:
    """Every fact the decision reads, taken once the lock is held. `beads` are the Beads labelled
    `nogg:settings` in any status; `live(record)` must fail closed, as the release's does."""
    overrides: Any                    # the project's `tier_overrides` block as configured now
    beads: list
    records: list
    via: str
    now: datetime
    console_config: dict = field(default_factory=dict)
    live: Callable[[dict], bool] = lambda record: record.get("state") in ct.LIVE_STATES


@dataclass
class SettingsEffects:
    """The calls the verb may make. `create(fields)` makes the settings Bead and answers its id;
    `note(bead, text)` appends one note to it; `exclusive(start_lead)` takes the settings lock and,
    for a Lead, the checkout-wide release lock (the Lead cap is checkout-wide)."""
    create: Callable[[dict], str]
    note: Callable[[str, str], None]
    launch: Callable[[list[str]], Any] = lambda argv: ct.LaunchResult(1, "")
    kickoff: Callable[[str, str], bool] = lambda name, message: False
    exclusive: Callable[[bool], Any] = lambda start_lead: ct._always_held()


def _bad(field_name: str, message: str) -> Refused:
    return Refused("bad_setting", message, field=field_name)


def check_request(fields: Mapping[str, Any], tiers: Iterable[str],
                  efforts: Mapping[str, Iterable[str]]) -> SettingsRequest:
    """The request's fields against the `tier_overrides` rules; `bad_setting` names the field."""
    tiers = tuple(tiers)
    tier, agent = fields.get("tier"), fields.get("agent")
    if not isinstance(tier, str) or tier not in tiers:
        raise _bad("tier", f"tier must be one of {', '.join(tiers)}")
    if agent == "antigravity" or agent == "agy":
        raise _bad("agent", "Antigravity carries its effort in its model name and is not overridden")
    if agent == "pi":
        raise _bad("agent", "Pi settings requests are not supported yet; set tier_overrides by hand")
    if not isinstance(agent, str) or agent not in REQUEST_AGENTS:
        raise _bad("agent", f"agent must be one of {', '.join(REQUEST_AGENTS)}")
    model, effort = fields.get("model"), fields.get("effort")
    if model is None and effort is None:
        raise _bad("model", "a request names a model, an effort or both")
    if model is not None and model != TABLE:
        problem = rules.model_problem(model)
        if problem:
            raise _bad("model", f"model {problem}")
    if effort is not None and effort != TABLE:
        problem = rules.effort_problem(effort, efforts.get(agent, ()))
        if problem:
            raise _bad("effort", f"effort {problem}")
    start = fields.get("start_lead", False)
    if not isinstance(start, bool):
        raise _bad("start_lead", "start_lead is true or false")
    return SettingsRequest(tier, agent, model, effort, bool(start))


def current_entry(overrides: Any, request: SettingsRequest) -> dict[str, str]:
    """The project's override for the request's tier and agent now (possibly empty)."""
    return rules.override_for(overrides if isinstance(overrides, dict) else {}, request.tier, request.agent)


def requested_entry(current: Mapping[str, str], request: SettingsRequest) -> dict[str, str]:
    """The override entry after the request: a value sets its key, `table` removes it."""
    entry = dict(current)
    for name in rules.OVERRIDE_KEYS:
        value = getattr(request, name)
        if value == TABLE:
            entry.pop(name, None)
        elif value is not None:
            entry[name] = value
    return {name: entry[name] for name in rules.OVERRIDE_KEYS if name in entry}


def summary(request: SettingsRequest) -> str:
    """"model gpt-6-luna, effort table default": the requested values in words."""
    parts = []
    for name in rules.OVERRIDE_KEYS:
        value = getattr(request, name)
        if value is not None:
            parts.append(f"{name} {'table default' if value == TABLE else value}")
    return ", ".join(parts)


def settings_title(request: SettingsRequest) -> str:
    return f"Settings: {request.tier} {request.agent} → {summary(request)}"


def value_text(entry: Mapping[str, str]) -> str:
    """The exact JSON value of the key after the change, or the removal of the key."""
    return json.dumps(dict(entry), separators=(", ", ": ")) if entry else "(remove the key)"


def settings_description(request: SettingsRequest, entry: Mapping[str, str]) -> str:
    """The fixed description of a settings Bead: the key, the exact value, and the steps. It holds
    no text of the requester: the model and effort have passed the string rules."""
    key = request.key
    if entry:
        change = f"Set the key `{key}` in `.nogging/config.json` to exactly this JSON value:\n\n    {value_text(entry)}"
    else:
        change = (f"Remove the key `{key}` from `.nogging/config.json`, so the model table's values apply again "
                  f"(remove `tier_overrides.{request.tier}` too if it is then empty, and `tier_overrides` if that "
                  f"is then empty).")
    return "\n".join([
        f"Settings request for tier {request.tier} and harness {request.agent}: {summary(request)}.",
        "",
        change,
        "",
        "Edit only that key; change nothing else in `.nogging/config.json`, and never the model table "
        "`.nogging/model-selection.json`. Then run `scripts/nogg models check`; it must pass. Commit the one "
        "change and open a pull request against develop; the change takes effect once it is merged.",
        "",
        "This Bead maps to no task of tasks.md, so `nogg task-done` does not apply to it.",
        "",
    ])


# A settings Lead runs on the cheapest tier: its whole job is a one-key config edit (Decision 3).
LEAD_TIER = "routine"


def settings_lead_arguments(bead: str, access: str) -> list[str]:
    """The argument vector after `nogg` for a settings Lead: a Lead launch on tier `routine`."""
    return [*ct.lead_arguments(bead, access), "--tier", LEAD_TIER]


def settings_kickoff_text(bead: str, request: SettingsRequest) -> str:
    """A settings Lead's kickoff: the Bead by id, and that its description is the whole task."""
    return (f"Claim Bead {bead} and implement it. It is a settings request for `{request.key}`, made by the "
            f"Product Owner; its description is the whole task: change only that key in .nogging/config.json, "
            f"run `scripts/nogg models check`, and open a pull request against develop. Use a dedicated "
            f"implementation worktree. It maps to no task of tasks.md, so skip `nogg task-done` for it. "
            f"Close the Bead after the pull request is open, with a note listing every commit SHA.")


def made_here(bead: dict, request: SettingsRequest, entry: Mapping[str, str]) -> bool:
    """True when a settings Bead's description is exactly the one its own request makes: a Bead is
    reused, and a Lead launched on it, only when its text is the verb's fixed text."""
    text = bead.get("description")
    return isinstance(text, str) and text.rstrip() == settings_description(request, entry).rstrip()


def _metadata_of(bead: dict) -> dict:
    meta = bead.get("metadata")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta)
        except ValueError:
            return {}
    return meta if isinstance(meta, dict) else {}


def mark_of(bead: Any) -> dict | None:
    """The `nogg_settings` mark of a Bead that carries the settings label, else None."""
    if not isinstance(bead, dict):
        return None
    labels = bead.get("labels") if isinstance(bead.get("labels"), list) else []
    mark = _metadata_of(bead).get(SETTINGS_KEY)
    if SETTINGS_LABEL not in labels or not isinstance(mark, dict):
        return None
    return mark


def open_requests(beads: Iterable[Any]) -> list[dict]:
    """The open settings Beads (any status but closed) with a well-formed id and mark."""
    found = []
    for bead in beads:
        mark = mark_of(bead)
        if mark is None or bead.get("status") == "closed":
            continue
        if isinstance(bead.get("id"), str) and BEAD_ID.match(bead["id"]):
            found.append(bead)
    return found


def _stamp(now: datetime) -> str:
    return now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def request_settings(request: SettingsRequest, read_facts: Callable[[], SettingsFacts],
                     effects: SettingsEffects) -> dict[str, Any]:
    """`nogg ticket settings` after the gate and the field check; returns the `data` document or
    raises Refused. The facts are read once the lock is held, so two requests never both create."""
    with effects.exclusive(request.start_lead) as held:
        if not held:
            raise Refused("busy", "another settings request, a release or a rework is running right now; "
                          "nothing was started")
        return _settings_held(request, read_facts(), effects)


def _settings_held(request: SettingsRequest, facts: SettingsFacts, effects: SettingsEffects) -> dict[str, Any]:
    origin = ORIGIN.get(facts.via)
    if origin is None:
        raise Refused("not_allowed", f"a settings request is not made for {facts.via}")
    if request.start_lead:
        # The Console settings are read before anything is made, so a bad one makes no Bead.
        ct.max_leads_of(facts.console_config)
        ct.access_of(facts.console_config, "lead_access")
    mine = request.mark()
    current = current_entry(facts.overrides, request)
    entry = requested_entry(current, request)
    base = {"key": request.key, "tier": request.tier, "agent": request.agent, "model": request.model,
            "effort": request.effort, "value": entry or None}

    def same_request(bead: dict) -> bool:
        mark = mark_of(bead)
        made = SettingsRequest(request.tier, request.agent, mark.get("model"), mark.get("effort"))
        outcome = requested_entry(current, made)
        return outcome == entry and made_here(bead, made, outcome)
    pending = [bead for bead in open_requests(facts.beads)
               if mark_of(bead).get("tier") == request.tier and mark_of(bead).get("agent") == request.agent]
    # The same request is an open one that leaves the key with this request's value and whose text
    # is the verb's own; any other open request for the key (another value, or a Bead whose text is
    # not the fixed text) is a conflict, said before `unchanged` so an open request that will change
    # the key is never hidden.
    same = next((bead for bead in pending if same_request(bead)), None)
    other = next((bead for bead in pending if bead is not same), None)
    if same is None and other is not None:
        raise Refused("settings_pending", f"settings Bead {other['id']} already requests a change of "
                      f"{request.key}; drop it on the Board or let its Lead finish first",
                      bead=other["id"], key=request.key)
    if same is None and entry == current:
        raise Refused("unchanged", f"{request.key} already has that value; nothing was requested",
                      key=request.key)
    if same is None:
        settings = effects.create({
            "title": settings_title(request),
            "description": settings_description(request, entry),
            "labels": [SETTINGS_LABEL],
            "priority": 2,
            "metadata": {SETTINGS_KEY: mine},
        })
        created = True
        try:
            effects.note(settings, f"settings request from the {origin} at {_stamp(facts.now)}: "
                                   f"{request.key} -> {value_text(entry)}")
            noted = True
        except GateRefused:
            noted = False
    else:
        settings, created, noted = same["id"], False, True
    data = {**base, "bead": settings, "created": created, "outcome": "created" if created else "existing",
            "launched": []}
    if not noted:
        data["note"] = "failed"
    if not request.start_lead:
        return data
    return _start_lead(request, settings, data, facts, effects)


def _start_lead(request: SettingsRequest, settings: str, data: dict, facts: SettingsFacts,
                effects: SettingsEffects) -> dict[str, Any]:
    """One Lead on the settings Bead, as a rework Lead starts: the cap, the usage gate, the routing
    of the `lead` role (inside `session launch`), the configured access; a live Lead answers."""
    max_leads = ct.max_leads_of(facts.console_config)
    access = ct.access_of(facts.console_config, "lead_access")
    base = {**data, "max_leads": max_leads, "access": access}
    leads = [rec for rec in facts.records if isinstance(rec, dict) and rec.get("role") == "lead" and facts.live(rec)]
    holder = next((rec for rec in leads if rec.get("bead_id") == settings), None)
    if holder is not None:
        return {**base, "outcome": "running", "session": holder.get("name")}
    if len(leads) >= max_leads:
        raise Refused("lead_cap_reached", f"{len(leads)} Leads already run in this checkout (console.max_leads is "
                      f"{max_leads}), so no Lead was started; settings Bead {settings} waits", **base)
    result = effects.launch(settings_lead_arguments(settings, access))
    if result.code == ct.USAGE_DENIED_EXIT:
        # Fixed text: the launch's own output can name paths or agents; only the reset time passes.
        found = ct.RESET.search(result.output or "")
        raise Refused("usage_denied", f"the usage gate refused the Lead's launch; settings Bead {settings} waits",
                      **base, **({"reset": found.group(1)} if found else {}))
    name_match = ct.LAUNCHED.search(result.output or "")
    if result.code != 0 or name_match is None:
        raise Refused("launch_failed", f"nogg session launch did not start a Lead (exit {result.code}); "
                      f"settings Bead {settings} waits", **base)
    name = name_match.group(1)
    message = settings_kickoff_text(settings, request)
    kicked = bool(effects.kickoff(name, message))
    entry = {"bead": settings, "session": name, "kickoff": "sent" if kicked else "failed"}
    if not kicked:
        entry["kickoff_message"] = message
    text = f"started Lead {name} on this settings request at {_stamp(facts.now)}"
    if not kicked:
        text += f"; the kickoff did not reach {name}: resend it with `nogg session kickoff {name}`"
    out = {**base, "outcome": "launched", "session": name, "launched": [entry]}
    try:
        effects.note(settings, text)
    except GateRefused:
        out["note"] = "failed"
    return out


# --- the `bd` wiring of the effects (scripts/nogg passes `run`) -----------------------------

def create_argv(fields: dict, actor: list[str], body_file: str) -> list[str]:
    """`bd create` of a settings Bead: the title as one `--title=<t>` element, the description only
    through the private file, its label and its mark."""
    return ["create", f"--title={fields['title']}", "--type", "task", "--priority", str(fields["priority"]),
            "--body-file", body_file, "--labels", ",".join(fields["labels"]),
            "--metadata", json.dumps(fields["metadata"], separators=(",", ":")), *actor, "--silent"]


def bd_create(actor: list[str], run: Callable[[list[str]], Any], tmpdir: str | None = None) -> Callable[[dict], str]:
    """The `create` effect through `run(argv)`: one `bd create`, its id from `--silent`."""
    from console_ticket_board import checked_write, private_body_file

    def create(fields: dict) -> str:
        with private_body_file(fields["description"], tmpdir) as path:
            output = checked_write(run, create_argv(fields, actor, path))
        lines = [line.strip() for line in output.splitlines() if line.strip()]
        if not lines or not BEAD_ID.match(lines[-1]):
            raise Refused("beads_unavailable", "Beads did not name the created settings Bead")
        return lines[-1]
    return create


def command_line_fields(args: Any) -> dict[str, Any]:
    """The fields an operator (or the Console, beside its grant) gives on the command line."""
    given = {name: getattr(args, name, None) for name in (*FIELDS, "key")}
    if getattr(args, "start_lead", False):
        given["start_lead"] = True
    return {name: value for name, value in given.items() if value is not None}


def bind(grant: dict | None, args: Any, make_key: Callable[[], str]) -> dict[str, Any]:
    """The request's fields: the grant's (a command-line field must equal it) or the flags. A
    grant always names `start_lead`; the key is checked like a create's."""
    from console_ticket_board import resolve_key
    from console_ticket_grants import bind_params
    fields = bind_params(grant, command_line_fields(args))
    # The key is checked, not stored: a repeat is recognised by its value (the open Bead), and the
    # Console's own key keeps one browser act from running twice.
    key = resolve_key(grant, fields, getattr(args, "key", None), make_key)
    fields.pop("key", None)
    check_key(key)
    return fields
