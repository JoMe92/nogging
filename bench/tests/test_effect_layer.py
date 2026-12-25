"""The instruction layer of an effect run (design Decision 3): small rules and medium builds over a
temporary Nogging-like repository with a small installer (``effect_fixtures``)."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pytest
import yaml
from effect_fixtures import TASK, UI_SKILL_V2, git, make_repo, record_data, write_record

from nogg_bench import effect_layer as el
from nogg_bench.effect_schema import with_defaults



# ------------------------------------------------------------------- small


def test_a_skill_path_names_its_skill():
    assert el.skill_of(".claude/skills/nogging-ui/SKILL.md") == "nogging-ui"
    assert el.skill_of(".agents/skills/nogging-ui/references/a.md") == "nogging-ui"
    assert el.skill_of("AGENTS.md") is None and el.skill_of("skills/SKILL.md") is None


def test_the_digest_is_over_sorted_paths_and_contents():
    a = el.digest({"b": "2", "a": "1"})
    assert a == el.digest({"a": "1", "b": "2"}) and len(a) == 64
    assert a != el.digest({"a": "1", "b": "3"}) and a != el.digest({"a": "1"})


def test_instruction_files_are_found_by_content(tmp_path):
    block = "A merged instruction block that is long enough to be matched inside a file.\n"
    sources = {"templates/skills/x/SKILL.md": b"skill text\n", "templates/agents-block.md": block.encode()}
    (tmp_path / ".claude/skills/x").mkdir(parents=True)
    (tmp_path / ".claude/skills/x/SKILL.md").write_bytes(b"skill text\n")
    (tmp_path / "AGENTS.md").write_text("# Project\n\n<!-- nogging:begin -->\n" + block + "<!-- nogging:end -->\n")
    (tmp_path / "scripts").mkdir()
    (tmp_path / "scripts/nogg").write_text("#!/bin/sh\n")
    changed = [".claude/skills/x/SKILL.md", "AGENTS.md", "scripts/nogg"]
    assert el.instruction_files(tmp_path, changed, sources) == {".claude/skills/x/SKILL.md", "AGENTS.md"}


def test_layer_rules_per_record_kind():
    def layer(arm, digest):
        return el.Layer("t", arm, Path("."), "c" * 40, digest, {})

    same = {"t": {"before": layer("before", "a" * 64), "after": layer("after", "a" * 64)}}
    other = {"t": {"before": layer("before", "a" * 64), "after": layer("after", "b" * 64)}}
    assert el.layer_problems("effect", other) == [] and el.layer_problems("a-a", same) == []
    assert "same instruction set (digest " + "a" * 64 in el.layer_problems("effect", same)[0]
    assert el.layer_problems("sensitivity", same)  # a sensitivity record compares two sets too
    [problem] = el.layer_problems("a-a", other)
    assert "a-a record needs equal instruction layers" in problem and "b" * 64 in problem


def test_the_installer_sees_no_credential_and_no_real_home(tmp_path):
    env = el.installer_env(tmp_path, {"PATH": "/bin", "HOME": "/home/op", "CLAUDE_CODE_OAUTH_TOKEN": "x" * 20,
                                      "LANG": "C.UTF-8"})
    assert env == {"PATH": "/bin", "HOME": str(tmp_path), "LANG": "C.UTF-8"}


# ------------------------------------------------------------------ medium


@pytest.fixture
def repo(tmp_path) -> dict:
    return make_repo(tmp_path)


def build(repo: dict, data: dict, tmp_path: Path, *, extra: dict | None = None) -> dict[str, el.Layer]:
    directory = write_record(repo["root"], data, "layer-record", commit=False, extra=extra)
    task = yaml.safe_load((repo["task_dir"] / "task.yaml").read_text())
    builder = el.Builder(repo["root"], repo["bench"], tmp_path / "scratch")
    return builder.build(task, with_defaults(data), directory)


def files(tree: Path) -> dict[str, bytes]:
    return {p.relative_to(tree).as_posix(): p.read_bytes() for p in sorted(tree.rglob("*"))
            if p.is_file() and ".git" not in p.relative_to(tree).parts}


def manifest(layer: el.Layer) -> dict[str, str]:
    """The ``files`` of the layer's installed manifest."""
    return json.loads((layer.repo / el.MANIFEST).read_text())["files"]


def assert_manifest_follows(layer: el.Layer) -> None:
    """Every listed file exists in the layer with the listed digest (what ``nogg doctor`` checks)."""
    listed = manifest(layer)
    assert listed
    for rel, sha in listed.items():
        path = layer.repo / rel
        assert path.is_file(), f"{layer.arm}: {rel} is listed but not installed"
        assert hashlib.sha256(path.read_bytes()).hexdigest() == sha, f"{layer.arm}: {rel} has another digest"
    assert el.MANIFEST not in layer.files  # the manifest is not an instruction file, so not in the digest


def test_a_skill_is_removed_from_one_arm(repo, tmp_path):
    data = record_data(repo["v1"], repo["v1"])
    data["before"]["without_skills"] = ["nogging-debugging"]
    layers = build(repo, data, tmp_path)
    before, after = files(layers["before"].repo), files(layers["after"].repo)
    assert not [p for p in before if "/nogging-debugging/" in p]
    assert {p for p in after if "/nogging-debugging/" in p} == {
        ".claude/skills/nogging-debugging/SKILL.md", ".agents/skills/nogging-debugging/SKILL.md"}
    # Every other installed file is identical in both arms; the manifest differs only by the removed skill.
    assert {p: v for p, v in after.items() if "/nogging-debugging/" not in p and p != el.MANIFEST} == {
        p: v for p, v in before.items() if p != el.MANIFEST}
    assert {p: v for p, v in manifest(layers["after"]).items() if "/nogging-debugging/" not in p} == manifest(
        layers["before"])
    assert layers["before"].digest != layers["after"].digest
    assert el.changed_skills(layers["before"], layers["after"]) == ["nogging-debugging"]


def test_the_scripts_come_from_the_before_ref(repo, tmp_path):
    layers = build(repo, record_data(repo["v1"], repo["v2"]), tmp_path)
    before, after = files(layers["before"].repo), files(layers["after"].repo)
    assert after["scripts/tool.sh"] == before["scripts/tool.sh"] == b"echo tool v1\n"
    assert json.loads(after[".nogging/config.json"]) == {"version": "1"}
    assert b"Check every label" in after[".claude/skills/nogging-ui/SKILL.md"]
    assert b"Check every label" in after[".agents/skills/nogging-ui/SKILL.md"]
    assert b"Check every label" not in before[".claude/skills/nogging-ui/SKILL.md"]
    assert sorted(p for p in after if after[p] != before.get(p)) == [
        ".agents/skills/nogging-ui/SKILL.md", ".claude/skills/nogging-ui/SKILL.md", el.MANIFEST]
    assert set(layers["after"].files) == {
        "AGENTS.md", ".claude/skills/nogging-ui/SKILL.md", ".agents/skills/nogging-ui/SKILL.md",
        ".claude/skills/nogging-debugging/SKILL.md", ".agents/skills/nogging-debugging/SKILL.md"}
    assert el.changed_skills(layers["before"], layers["after"]) == ["nogging-ui"]


def test_the_layer_is_one_commit_on_the_base(repo, tmp_path):
    layers = build(repo, record_data(repo["v1"], repo["v2"]), tmp_path)
    task = yaml.safe_load((repo["task_dir"] / "task.yaml").read_text())
    for layer in layers.values():
        log = git(layer.repo, "log", "--format=%H %s").splitlines()
        assert log == [f"{layer.commit} instruction layer", f"{task['base_commit']} base"]
        assert git(layer.repo, "log", "-1", "--format=%P", layer.commit).strip() == task["base_commit"]
        base_time = int(git(layer.repo, "log", "-1", "--format=%ct", task["base_commit"]))
        assert git(layer.repo, "log", "-1", "--format=%ct %at", layer.commit).split() == [str(base_time + 1)] * 2
        assert git(layer.repo, "status", "--porcelain") == ""
        assert git(layer.repo, "remote") == ""
    assert layers["before"].commit != layers["after"].commit


def test_the_installer_ran_without_the_credential(repo, tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "sk-ant-oat-never-for-the-installer-0123")
    build(repo, record_data(repo["v1"], repo["v2"]), tmp_path)
    seen = json.loads((tmp_path / "scratch" / "nogging" / "installer-env.json").read_text())
    assert seen["seen"] == [] and seen["home"].startswith(str(tmp_path / "scratch"))


def test_a_patch_changes_the_installed_instruction_files(repo, tmp_path):
    patch = (
        "--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -2,3 +2,4 @@\n # Demo agents block\n \n"
        "+Stop after your first edit and do not run the tests.\n"
        " Work on the claimed task only. Keep every commit small and give it a clear message.\n"
    )
    data = record_data(repo["v1"], repo["v1"], kind="sensitivity")
    data["after"]["patch"] = "damaged.patch"
    layers = build(repo, data, tmp_path, extra={"damaged.patch": patch})
    assert b"Stop after your first edit" in files(layers["after"].repo)["AGENTS.md"]
    assert b"Stop after your first edit" not in files(layers["before"].repo)["AGENTS.md"]
    assert layers["before"].digest != layers["after"].digest


def test_equal_instruction_sets_give_equal_digests(repo, tmp_path):
    layers = build(repo, record_data(repo["v1"], repo["v1b"]), tmp_path)
    assert layers["before"].digest == layers["after"].digest
    assert el.layer_problems("effect", {TASK: layers})


def test_an_installer_that_refuses_fails_the_build(repo, tmp_path):
    (repo["root"] / "REFUSE").write_text("")
    git(repo["root"], "add", "REFUSE")
    git(repo["root"], "commit", "-qm", "refuse")
    head = git(repo["root"], "rev-parse", "HEAD").strip()
    with pytest.raises(el.LayerError, match="preflight: refused on purpose"):
        build(repo, record_data(head, repo["v2"]), tmp_path)


def test_a_ref_without_an_installer_fails_the_build(repo, tmp_path):
    git(repo["root"], "rm", "-q", "bin/cli.js")
    git(repo["root"], "commit", "-qm", "no installer")
    head = git(repo["root"], "rev-parse", "HEAD").strip()
    with pytest.raises(el.LayerError, match="has no bin/cli.js"):
        build(repo, record_data(repo["v1"], head), tmp_path)


def test_a_skill_the_layer_does_not_install_cannot_be_removed(repo, tmp_path):
    data = record_data(repo["v1"], repo["v2"])
    data["before"]["without_skills"] = ["nogging-nonexistent"]
    with pytest.raises(el.LayerError, match="nogging-nonexistent"):
        build(repo, data, tmp_path)


def test_the_same_files_give_the_same_layer_commit(repo, tmp_path):
    data = record_data(repo["v1"], repo["v2"])
    first = build(repo, data, tmp_path / "one")
    second = build(repo, data, tmp_path / "two")
    for arm in ("before", "after"):
        assert first[arm].commit == second[arm].commit and first[arm].digest == second[arm].digest


def test_a_patch_may_touch_only_instruction_files(repo, tmp_path):
    patch = "--- a/scripts/tool.sh\n+++ b/scripts/tool.sh\n@@ -1 +1 @@\n-echo tool v1\n+echo tool patched\n"
    data = record_data(repo["v1"], repo["v1"], kind="sensitivity")
    data["after"]["patch"] = "tooling.patch"
    with pytest.raises(el.LayerError, match="touches scripts/tool.sh, which the after layer"):
        build(repo, data, tmp_path, extra={"tooling.patch": patch})


def test_a_merged_block_is_found_in_a_file_with_crlf_line_endings(tmp_path):
    block = "A merged instruction block that is long enough to be matched inside a file.\nSecond line.\n"
    (tmp_path / "AGENTS.md").write_bytes(("# Project\r\n\r\n" + block.strip().replace("\n", "\r\n") + "\r\n").encode())
    assert el.instruction_files(tmp_path, ["AGENTS.md"], {"templates/agents-block.md": block.encode()}) == {"AGENTS.md"}


# ------------------------------------------ the installed manifest follows the arm (Decision 18, item 5)


def _tooling_manifest(repo: dict, tmp_path: Path) -> dict[str, str]:
    task = yaml.safe_load((repo["task_dir"] / "task.yaml").read_text())
    builder = el.Builder(repo["root"], repo["bench"], tmp_path / "tooling-only")
    installed = builder.install(task, repo["v1"], tmp_path / "tooling-only" / "tree")
    return json.loads((installed.tree / el.MANIFEST).read_text())["files"]


def test_the_installed_manifest_follows_the_arm_for_a_ref_difference(repo, tmp_path):
    layers = build(repo, record_data(repo["v1"], repo["v2"]), tmp_path)
    for layer in layers.values():
        assert_manifest_follows(layer)
    before, after = manifest(layers["before"]), manifest(layers["after"])
    assert set(before) == set(after)
    changed = sorted(p for p in after if after[p] != before[p])
    assert changed == [".agents/skills/nogging-ui/SKILL.md", ".claude/skills/nogging-ui/SKILL.md"]
    v2_skill = hashlib.sha256(UI_SKILL_V2.encode()).hexdigest()
    assert {after[p] for p in changed} == {v2_skill}
    # Every other entry stays as the tooling install wrote it: the scripts are the before ref's.
    tooling = _tooling_manifest(repo, tmp_path)
    assert {p: v for p, v in after.items() if p not in changed} == {p: v for p, v in tooling.items() if p not in changed}
    assert before == tooling
    assert after["scripts/tool.sh"] == hashlib.sha256(b"echo tool v1\n").hexdigest()
    raw = (layers["after"].repo / el.MANIFEST).read_text()
    head = json.loads(raw)
    assert (head["manifest_version"], head["nogging_version"]) == (1, "1")  # the tooling install's
    # Written back in the installer's own format (JSON.stringify(..., null, 2) and a newline).
    assert raw == json.dumps(head, indent=2) + "\n" and list(head["files"]) == sorted(head["files"])


def test_the_installed_manifest_has_no_entry_for_a_removed_skill(repo, tmp_path):
    data = record_data(repo["v1"], repo["v1"])
    data["before"]["without_skills"] = ["nogging-debugging"]
    layers = build(repo, data, tmp_path)
    for layer in layers.values():
        assert_manifest_follows(layer)
    assert not [p for p in manifest(layers["before"]) if "/nogging-debugging/" in p]
    assert {p for p in manifest(layers["after"]) if "/nogging-debugging/" in p} == {
        ".claude/skills/nogging-debugging/SKILL.md", ".agents/skills/nogging-debugging/SKILL.md"}


def test_the_installed_manifest_lists_the_patched_content(repo, tmp_path):
    patch = (
        "--- a/.claude/skills/nogging-ui/SKILL.md\n+++ b/.claude/skills/nogging-ui/SKILL.md\n@@ -4 +4,2 @@\n"
        " Use the existing design tokens; never add a new colour literal.\n+Add a new colour whenever you like.\n"
    )
    data = record_data(repo["v1"], repo["v1"], kind="sensitivity")
    data["after"]["patch"] = "damaged.patch"
    layers = build(repo, data, tmp_path, extra={"damaged.patch": patch})
    for layer in layers.values():
        assert_manifest_follows(layer)
    rel = ".claude/skills/nogging-ui/SKILL.md"
    patched = (layers["after"].repo / rel).read_bytes()
    assert b"Add a new colour whenever you like." in patched
    assert manifest(layers["after"])[rel] == hashlib.sha256(patched).hexdigest() != manifest(layers["before"])[rel]
    assert {p: v for p, v in manifest(layers["after"]).items() if p != rel} == {
        p: v for p, v in manifest(layers["before"]).items() if p != rel}


def test_the_installed_manifest_lists_a_skill_only_the_arm_installs(repo, tmp_path):
    root = repo["root"]
    git(root, "checkout", "-q", "-b", "new-skill", repo["v1"])
    new_skill = "---\nname: nogging-new\ndescription: A skill only the after ref has.\n---\nDo the new thing.\n"
    (root / "templates/skills/nogging-new").mkdir(parents=True)
    (root / "templates/skills/nogging-new/SKILL.md").write_text(new_skill)
    git(root, "add", ".")
    git(root, "commit", "-qm", "a new skill")
    head = git(root, "rev-parse", "HEAD").strip()
    git(root, "checkout", "-q", "main")
    layers = build(repo, record_data(repo["v1"], head), tmp_path)
    for layer in layers.values():
        assert_manifest_follows(layer)
    added = {p for p in manifest(layers["after"]) if "/nogging-new/" in p}
    assert added == {".claude/skills/nogging-new/SKILL.md", ".agents/skills/nogging-new/SKILL.md"}
    assert not [p for p in manifest(layers["before"]) if "/nogging-new/" in p]


def test_an_a_a_record_has_equal_digests_and_equal_manifests(repo, tmp_path):
    data = record_data(repo["v1"], repo["v1"], kind="a-a")
    layers = build(repo, data, tmp_path)
    assert layers["before"].digest == layers["after"].digest
    assert el.layer_problems("a-a", {TASK: layers}) == []
    assert (layers["before"].repo / el.MANIFEST).read_bytes() == (layers["after"].repo / el.MANIFEST).read_bytes()
    for layer in layers.values():
        assert_manifest_follows(layer)

