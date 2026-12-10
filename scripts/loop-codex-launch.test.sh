#!/usr/bin/env bash
# SPEC-h9k5: a restricted Codex loop run has no command tool and starts no turn of
# its own. A stub `codex` records each launch and renders a tool list.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib/test-env.sh"
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python3 - "$root" <<'PY'
from pathlib import Path
import json, os, subprocess, sys, tempfile, tomllib

source = Path(sys.argv[1])
os.environ.pop('NOGG_STARTUP_LOG', None)
wrapper = source / 'scripts/session-launch'

STUB = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
state = pathlib.Path(os.environ["STUB_STATE"])
args = sys.argv[1:]
if args == ["--help"]:
    print("Usage: codex [OPTIONS]")
    sys.exit(0)
if args[:2] == ["mcp", "list"]:
    print((state / "mcp").read_text())
    sys.exit(0)
if args[:2] != ["debug", "prompt-input"]:
    with (state / "launches").open("a") as log:
        log.write(json.dumps(args) + "\n")
    sys.exit(0)
mode = (state / "mode").read_text().strip()
disabled = [args[i + 1] for i, arg in enumerate(args) if arg == "--disable"]
nested = ["apply_patch", "view_image"]
if mode == "leaky" or "shell_tool" not in disabled:
    nested += ["exec_command", "write_stdin"]
decls = "\n".join(f"declare const tools: {{ {name}(args: {{}}): Promise<string>; }};" for name in nested)
print(json.dumps([
    {"type": "additional_tools", "role": "developer", "tools": [
        {"type": "namespace", "name": "functions", "tools": [
            {"type": "custom", "name": "exec", "description": "await tools.exec_command(...)\n" + decls},
            {"type": "function", "name": "wait"}]}]},
    {"type": "message", "role": "user", "content": []}]))
'''

with tempfile.TemporaryDirectory(prefix='nogg loop codex ') as td:
    scratch = Path(td)
    bin_dir, state, work = scratch / 'bin', scratch / 'state', scratch / 'work'
    for directory in (bin_dir, state, work):
        directory.mkdir()
    subprocess.run(['git', 'init', '-q', str(work)], check=True)
    stub = bin_dir / 'codex'
    stub.write_text(STUB)
    stub.chmod(0o755)
    env = dict(os.environ, PATH=f'{bin_dir}{os.pathsep}{os.environ["PATH"]}', STUB_STATE=str(state))
    loop_text = 'Loop rules: "quoted", \\backslash, ümlaut, del \x7f\nsecond line\n'
    features = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use']
    prompt = scratch / 'loop.md'
    prompt.write_text(loop_text, encoding='utf-8')

    def launch(*extra, mode='sound', mcp='[]'):
        (state / 'mode').write_text(mode)
        (state / 'mcp').write_text(mcp)
        (state / 'launches').write_text('')
        argv = [str(wrapper), '--agent', 'codex', '--sandbox', 'workspace-write', '--approval', 'on-request',
                '--network', 'off', '--writable-roots', '[]', '--prompt', str(prompt), '--cwd', str(work)]
        result = subprocess.run(argv + list(extra), env=env, capture_output=True, text=True)
        rows = (state / 'launches').read_text().splitlines()
        return result, [json.loads(row) for row in rows]

    def flag_values(argv, flag):
        return [argv[i + 1] for i, arg in enumerate(argv) if arg == flag]

    def instructions(argv):
        found = [v for v in flag_values(argv, '-c') if v.startswith('developer_instructions=')]
        assert len(found) == 1, argv
        return tomllib.loads(found[0])['developer_instructions']

    # --- restricted: no command tool, no turn of its own -------------------
    result, launches = launch('--read-only', '--instructions-only', '--no-commands')
    assert result.returncode == 0, result.stderr
    assert len(launches) == 1, launches
    argv = launches[0]
    assert flag_values(argv, '--disable') == features, argv
    assert flag_values(argv, '--sandbox') == ['read-only'], argv
    assert '--add-dir' not in argv, argv
    assert instructions(argv) == loop_text
    assert 'no command tools' in result.stdout
    # Every argument is a flag or its value: nothing could start a turn.
    assert argv[-2] == '-c' and argv[-1].startswith('developer_instructions='), argv

    # --- an unproven removal never starts the agent ------------------------
    result, launches = launch('--read-only', '--instructions-only', '--no-commands', mode='leaky')
    assert result.returncode != 0 and 'exec_command, write_stdin' in result.stderr, result.stderr
    assert launches == [], launches

    # --- an MCP server is invisible to that proof, so it refuses -----------
    enabled = json.dumps([{'name': 'demo', 'enabled': True}])
    result, launches = launch('--read-only', '--no-commands', mcp=enabled)
    assert result.returncode != 0 and 'MCP servers enabled (demo)' in result.stderr, result.stderr
    assert launches == [], launches
print('loop-codex-launch: ok')
PY
