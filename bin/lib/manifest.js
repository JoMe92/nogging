'use strict';

// The install manifest. Source paths are relative to the package root
// (the checkout of this repo that `npx` runs); destination paths are relative
// to the target git repository root.
//
// File classes:
//   verbatim  - copied and overwritten on every `init` and `update`
//   docs      - reference docs, copied verbatim into docs/nogging/
//   scaffold  - written only when absent, never overwritten (by `update` too
//               when the item sets onUpdate)
//   merge     - foreign files edited idempotently (see lib/merge.js)
//   rendered  - generated from templates/ with target-specific values

module.exports = {
  // Individual files copied verbatim.
  verbatim: [
    'scripts/nogg',
    'scripts/nogg_usage.py',
    'scripts/nogg_usage_zai.py',
    'scripts/lib/session_backend.py',
    'scripts/lib/agent_routing.py',
    'scripts/lib/tier_overrides.py',
    'scripts/lib/change_history.py',
    'scripts/lib/hidden_chars.py',
    'scripts/lib/spec_ids.py',
    'scripts/lib/ceremony.py',
    'scripts/lib/ceremony_lite.py',
    'scripts/lib/ceremony_cli.py',
    'scripts/lib/project_workflow.py',
    'scripts/lib/testing_cli.py',
    'scripts/lib/worktree_cli.py',
    'scripts/lib/worktree_adopt.py',
    'scripts/lib/t3_setup.py',
    'scripts/lib/doctor_cli.py',
    'scripts/lib/recover_cli.py',
    'scripts/lib/bead_context.py',
    'scripts/lib/bead_id.py',
    'scripts/lib/discoveries_cli.py',
    'scripts/lib/bead_cli.py',
    'scripts/lib/bead_writes.py',
    'scripts/lib/bead_checks.py',
    'scripts/lib/pull_request.py',
    'scripts/lib/acceptance_report.py',
    'scripts/lib/task_mapping.py',
    'scripts/lib/bead_handoff.py',
    'scripts/lib/writer_authority.py',
    'scripts/lib/operator_terminal.py',
    'scripts/lib/loop_schedule.py',
    'scripts/lib/loop_config.py',
    'scripts/lib/loop_state.py',
    'scripts/lib/loop_runner.py',
    'scripts/lib/loop_cli.py',
    'scripts/lib/session_backend_tmux.py',
    'scripts/lib/session_backend_herdr.py',
    'scripts/lib/pi_session.py',
    'scripts/lib/session_codex_delivery.py',
    'scripts/lib/session_pi_inbox.py',
    'scripts/lib/session_composer.py',
    'scripts/lib/session_signals.py',
    'scripts/lib/session_redaction.py',
    'scripts/lib/session_emit.py',
    'scripts/lib/session_hooks.py',
    'scripts/lib/session_dispatch.py',
    'scripts/lib/orchestrator_selection.py',
    'scripts/lib/orchestrator_authority.py',
    'scripts/lib/orchestrator_recovery.py',
    'scripts/lib/orchestrator_happier.py',
    'scripts/lib/orchestrator_status.py',
    'scripts/lib/session_pause.py',
    'scripts/lib/session_wake.py',
    'scripts/lib/session_view.py',
    'scripts/lib/session_warm.py',
    'scripts/lib/session_capacity.py',
    'scripts/lib/startup_progress.py',
    'scripts/lib/nogg_launch.py',
    'scripts/lib/openspec_guard.py',
    'scripts/lib/plan_records.py',
    'scripts/lib/task_tick.py',
    'scripts/lib/writer_check.py',
    'scripts/lib/fast_lane.py',
    'scripts/lib/read_only.py',
    'scripts/lib/testing_ci.py',
    'scripts/lib/testing_nightly.py',
    'scripts/lib/testing_report.py',
    'scripts/lib/testing_runs.py',
    'scripts/lib/testing_state.py',
    'scripts/lib/testing_slots.py',
    'scripts/lib/testing_stages.py',
    'scripts/lib/testing_tasks.py',
    'scripts/lib/token_usage_adapters.py',
    'scripts/lib/token_usage_antigravity.py',
    'scripts/lib/orchestrator_cli.py',
    'scripts/lib/token_usage_cli.py',
    'scripts/lib/token_usage_collect.py',
    'scripts/lib/token_usage_report.py',
    'scripts/lib/token_usage_store.py',
    'scripts/lib/token_usage_sync.py',
    'scripts/lib/testing_diff.py',
    'scripts/lib/test-env.sh',
    'scripts/lib/test-fixture-config.sh',
    'scripts/session-launch',
    'scripts/openspec-sandbox',
    'scripts/session-log-writer',
    'scripts/session-pty-recorder',
    'scripts/install-hooks',
    'scripts/test',
    'scripts/nogg.test.sh',
    'scripts/loop-cli.test.sh',
    'scripts/agent-routing.test.sh',
    'scripts/worktree-workflow.test.sh',
    'scripts/check-branch-name',
    'scripts/check-test-integrity',
    'scripts/check-openspec-writes',
    'scripts/hooks/commit-msg',
    'scripts/hooks/pre-commit',
    'scripts/hooks/pre-push',
    'scripts/hooks/pre-rebase',
    'scripts/hooks/agy-guard',
    'scripts/hooks/pre-tool-use-openspec-guard',
    'scripts/hooks/session-start-cloud-bootstrap',
    'scripts/hooks/commit-msg.test.sh',
    'scripts/pre-rebase-guard.test.sh',
    'scripts/hooks/branch-name.test.sh',
    'scripts/hooks/session-start-cloud-bootstrap.test.sh',
    'templates/agent-routing.pi-first.json',
    'templates/claude/orchestrator-permissions.example.json',
    // The lite spec template `nogg lite` renders (adaptive-ceremony): read from
    // templates/lite/ beside scripts/, in this repository and in a target alike.
    'templates/lite/proposal.md',
    'templates/lite/openspec.yaml',
    'templates/lite/tasks.md',
  ],

  // Directories copied verbatim (recursive).
  verbatimDirs: [
    { from: 'templates/t3/schedules', to: '.nogging/templates/t3/schedules' },
    { from: 'templates/t3/roles', to: '.nogging/templates/t3/roles' },
    { from: 'templates/ci', to: '.nogging/templates/ci' },
    { from: '.agents/skills', to: '.agents/skills' },
    { from: 'templates/antigravity/skills', to: '.agents/skills' },
    // The Claude Code payload: the one specialist definition (code-reviewer) and repository-scoped
    // workflow commands. Settings remain under mergeClaudeSettings() so a
    // target repository's unrelated Claude configuration is preserved.
    { from: '.claude/agents', to: '.claude/agents' },
    { from: '.claude/commands', to: '.claude/commands' },
    // The Codex payload: the execpolicy floor (.codex/rules/) and the workflow
    // prompts (.codex/prompts/). Both ride the package "files" list.
    // mergeCodex() preserves a `bd`-written .codex/hooks.json separately.
    { from: '.codex/rules', to: '.codex/rules' },
    { from: '.codex/prompts', to: '.codex/prompts' },
    // The Pi payload: the workflow prompts (.pi/prompts/) and Nogging's own
    // extensions (.pi/extensions/): the guard, Pi's project-local floor since
    // it has no native sandbox or execution-policy mechanism, and the lifecycle,
    // context and Beads tools (nogging-beads.ts) extensions every supervised Pi
    // launch loads. Both ride the package "files" list.
    { from: '.pi/prompts', to: '.pi/prompts' },
    { from: '.pi/extensions', to: '.pi/extensions' },
    // The Nogging Pi extension home (.pi/nogging/): opt-in extensions such as
    // glm-usage, enabled per repository through `pi_extensions`. Shipping the
    // tree enables nothing; templates/nogging-config.json scaffolds [].
    { from: '.pi/nogging', to: '.pi/nogging' },
    { from: 'schemas', to: 'schemas' },
    // launch-profiles ships both the Claude settings files (<level>.json) and
    // the Codex launch specs (<level>.codex.toml); the whole directory rides
    // along, and package.json "files" lists it.
    { from: '.nogging/launch-profiles', to: '.nogging/launch-profiles' },
    { from: '.nogging/launch-prompts', to: '.nogging/launch-prompts' },
  ],

  // Reference docs: package docs/<name> -> target docs/nogging/<name>.
  docs: [
    { from: 'docs/operating-model.md', to: 'docs/nogging/operating-model.md' },
    { from: 'docs/architecture.md', to: 'docs/nogging/architecture.md' },
    { from: 'docs/compatibility.md', to: 'docs/nogging/compatibility.md' },
    { from: 'docs/failure-recovery.md', to: 'docs/nogging/failure-recovery.md' },
    { from: 'docs/using-with-codex.md', to: 'docs/nogging/using-with-codex.md' },
    { from: 'docs/using-with-pi.md', to: 'docs/nogging/using-with-pi.md' },
    { from: 'docs/agent-capabilities.md', to: 'docs/nogging/agent-capabilities.md' },
    { from: 'docs/pi-extensions.md', to: 'docs/nogging/pi-extensions.md' },
    { from: 'docs/pi-primary.md', to: 'docs/nogging/pi-primary.md' },
    { from: 'docs/agent-capabilities.md', to: 'docs/nogging/agent-capabilities.md' },
    { from: 'docs/using-with-antigravity.md', to: 'docs/nogging/using-with-antigravity.md' },
    { from: 'docs/using-with-herdr.md', to: 'docs/nogging/using-with-herdr.md' },
    { from: 'docs/using-with-claude-code.md', to: 'docs/nogging/using-with-claude-code.md' },
    { from: 'docs/using-with-t3.md', to: 'docs/nogging/using-with-t3.md' },
    { from: 'docs/project-chat.md', to: 'docs/nogging/project-chat.md' },
    { from: 'docs/security-model.md', to: 'docs/nogging/security-model.md' },
    { from: 'docs/worktree-workflow.md', to: 'docs/nogging/worktree-workflow.md' },
    { from: 'docs/model-selection.md', to: 'docs/nogging/model-selection.md' },
    { from: 'docs/token-usage.md', to: 'docs/nogging/token-usage.md' },
    { from: 'docs/scheduled-loops.md', to: 'docs/nogging/scheduled-loops.md' },
    { from: 'docs/session-wake.md', to: 'docs/nogging/session-wake.md' },
    { from: 'docs/test-control.md', to: 'docs/nogging/test-control.md' },
    { from: 'docs/work-context.md', to: 'docs/nogging/work-context.md' },
    { from: 'docs/testing-policy.md', to: 'docs/nogging/testing-policy.md' },
  ],

  // Written only when the destination does not already exist.
  scaffold: [
    { from: 'openspec/config.yaml', to: 'openspec/config.yaml' },
    { from: 'templates/openspec-project.md', to: 'openspec/project.md' },
    {
      from: 'templates/nogging-config.json',
      to: '.nogging/config.json',
      transform: 'noggingConfig',
    },
    // onUpdate: also scaffolded by `update`, so upgraded installs gain it.
    {
      from: 'templates/model-selection.json',
      to: '.nogging/model-selection.json',
      onUpdate: true,
    },
  ],

  // chmod 0755 after copying (destination-relative).
  executable: [
    'scripts/nogg',
    'scripts/session-launch',
    'scripts/openspec-sandbox',
    'scripts/session-log-writer',
    'scripts/install-hooks',
    'scripts/test',
    'scripts/check-branch-name',
    'scripts/check-test-integrity',
    'scripts/check-openspec-writes',
    'scripts/hooks/commit-msg',
    'scripts/hooks/pre-commit',
    'scripts/hooks/pre-push',
    'scripts/hooks/pre-rebase',
    'scripts/hooks/agy-guard',
    'scripts/hooks/pre-tool-use-openspec-guard',
    'scripts/hooks/session-start-cloud-bootstrap',
  ],

  // Lines ensured present in the target .gitignore (under a Nogging comment).
  gitignore: [
    '.nogging/locks/',
    '.nogging/state/',
    '.nogging/reports/',
    '__pycache__/',
    '*.py[cod]',
  ],

  // Shipped paths a release no longer ships. `update` removes one that still matches
  // its recorded digest (installed manifest, or a release baseline without one), keeps and
  // reports a modified one, and leaves alone one it never recorded (install.js retireFiles). `hookMarker` names the
  // Claude Code hook whose `.claude/settings.json` entry goes with the file.
  retired: [
    {
      path: 'scripts/hooks/pre-tool-use-lead-launch-guard',
      hookMarker: 'pre-tool-use-lead-launch-guard',
    },
    { path: 'scripts/hooks/pre-tool-use-lead-launch-guard.test.sh' },
    // The Console tree of 3.x (t3-remove-console): every file an install recorded under console/.
    { path: 'console' },
    { path: 'scripts/dashboard' },
    { path: 'scripts/lib/dashboard_graph.py' },
    { path: 'scripts/lib/dashboard_metrics.py' },
    { path: 'scripts/lib/dashboard_security.py' },
    { path: 'scripts/lib/dashboard_server.py' },
    { path: 'scripts/lib/dashboard_service.py' },
    { path: 'scripts/lib/dashboard_slow_sources.py' },
    { path: 'scripts/lib/dashboard_sources.py' },
    // The read API, the ticket, planner and evidence modules and the Console readers of 3.x
    // (t3-remove-console TASK-T3R-007, -008, -009): every scripts/lib module a 3.69.0 install
    // recorded that no release ships now, the read API schemas and the Pi web search tool.
    { path: 'scripts/lib/console_api.py' },
    { path: 'scripts/lib/console_api_watch.py' },
    { path: 'scripts/lib/console_watch_transport.py' },
    { path: 'scripts/lib/console_watch_diff.py' },
    { path: 'scripts/lib/console_watch_sources.py' },
    { path: 'scripts/lib/console_api_detail.py' },
    { path: 'scripts/lib/console_api_routing.py' },
    { path: 'scripts/lib/console_api_capabilities.py' },
    { path: 'scripts/lib/console_api_tickets.py' },
    { path: 'scripts/lib/console_api_ticket_detail.py' },
    { path: 'scripts/lib/console_intervention.py' },
    { path: 'scripts/lib/console_ticket_grants.py' },
    { path: 'scripts/lib/console_ticket.py' },
    { path: 'scripts/lib/console_ticket_compare.py' },
    { path: 'scripts/lib/console_ticket_evidence.py' },
    { path: 'scripts/lib/console_api_evidence.py' },
    { path: 'scripts/lib/console_api_attention.py' },
    { path: 'scripts/lib/console_attention_sessions.py' },
    { path: 'scripts/lib/console_api_delivery.py' },
    { path: 'scripts/lib/console_api_discoveries.py' },
    { path: 'scripts/lib/console_api_graph.py' },
    { path: 'scripts/lib/console_api_health.py' },
    { path: 'scripts/lib/console_api_release.py' },
    { path: 'scripts/lib/console_api_plan.py' },
    { path: 'scripts/lib/console_api_diff.py' },
    { path: 'scripts/lib/console_ids.py' },
    { path: 'scripts/lib/console_api_usage.py' },
    { path: 'scripts/lib/console_api_chat.py' },
    { path: 'scripts/lib/console_chat_images.py' },
    { path: 'scripts/lib/console_chat_lines.py' },
    { path: 'scripts/lib/console_chat_adapters.py' },
    { path: 'scripts/lib/console_chat_time.py' },
    { path: 'scripts/lib/console_chat_unread.py' },
    { path: 'scripts/lib/console_chat_source.py' },
    { path: 'scripts/lib/console_chat_paging.py' },
    { path: 'scripts/lib/console_chat_snapshot.py' },
    { path: 'scripts/lib/console_chat_display.py' },
    { path: 'scripts/lib/console_chat_sender.py' },
    { path: 'scripts/lib/console_api_insights.py' },
    { path: 'scripts/lib/console_api_insights_sources.py' },
    { path: 'scripts/lib/console_api_work_record.py' },
    { path: 'scripts/lib/planner_claude.py' },
    { path: 'scripts/lib/planner_codex.py' },
    { path: 'scripts/lib/planner_transfer.py' },
    { path: 'scripts/lib/planner_integration.py' },
    { path: 'scripts/lib/release_scope.py' },
    { path: 'scripts/lib/planner_pi.py' },
    { path: 'scripts/lib/planner_pi_readers.ts' },
    { path: 'scripts/lib/planner_source.py' },
    { path: 'scripts/lib/planner_web_search.py' },
    { path: 'scripts/lib/console_roadmap_plan.py' },
    { path: 'scripts/lib/console_queue.py' },
    { path: 'scripts/lib/console_automation.py' },
    { path: 'scripts/lib/automation_key.py' },
    { path: 'scripts/lib/console_decision.py' },
    { path: 'scripts/lib/console_receipts.py' },
    { path: 'scripts/lib/console_chat_questions.py' },
    { path: 'scripts/lib/console_chat_send.py' },
    { path: 'scripts/lib/console_chat_image_copy.py' },
    { path: 'scripts/lib/console_session_start.py' },
    { path: 'scripts/lib/console_ticket_board.py' },
    { path: 'scripts/lib/console_ticket_review.py' },
    { path: 'scripts/lib/console_ticket_settings.py' },
    { path: 'scripts/lib/api_cli.py' },
    { path: 'scripts/lib/ticket_cli.py' },
    { path: 'scripts/lib/console_send_cli.py' },
    { path: 'scripts/lib/console_sources_cli.py' },
    { path: 'scripts/lib/evidence_roadmap_cli.py' },
    { path: 'scripts/lib/console_planner_cli.py' },
    { path: 'scripts/lib/dashboard_cache.py' },
    { path: 'scripts/lib/dashboard_model.py' },
    { path: 'scripts/lib/dashboard_retired.py' },
    { path: 'schemas/console-api/' },
    { path: '.pi/nogging/extensions/web-fetch/search-tool.ts' },
    // The Console and dashboard reference docs of 3.x (t3-remove-console TASK-T3R-010): the copies
    // an install recorded under docs/nogging/.
    { path: 'docs/nogging/dashboard.md' },
    { path: 'docs/nogging/console.md' },
    { path: 'docs/nogging/console-api.md' },
    { path: 'docs/nogging/console-design-system.md' },
    // The skills Nogging no longer ships (lean-instruction-set TASK-LIS-004, design Decision 7):
    // OpenSpec's six workflow skills and their target marker, bd's own Beads skill, and
    // planner-handoff from every skill root. A directory entry covers the files recorded under it;
    // `openspec init` or `bd setup codex` brings the upstream skills back.
    { path: '.agents/skills/openspec-apply-change/' },
    { path: '.agents/skills/openspec-archive-change/' },
    { path: '.agents/skills/openspec-explore/' },
    { path: '.agents/skills/openspec-propose/' },
    { path: '.agents/skills/openspec-sync-specs/' },
    { path: '.agents/skills/openspec-update-change/' },
    { path: '.agents/skills/.openspec-target' },
    { path: '.agents/skills/beads/' },
    { path: '.agents/skills/planner-handoff/' },
    { path: '.claude/skills/planner-handoff/' },
    // The specialist definitions Nogging no longer ships (lean-instruction-set TASK-LIS-008,
    // design Decision 15): only `.claude/agents/code-reviewer.md` stays. An edited copy is kept
    // and named; no Nogging tool offers it any more, but Claude Code itself still loads every file
    // in .claude/agents, so the owner deletes it to be rid of it.
    { path: '.claude/agents/architect.md' },
    { path: '.claude/agents/backend-engineer.md' },
    { path: '.claude/agents/frontend-engineer.md' },
    { path: '.claude/agents/test-runner.md' },
    { path: '.claude/agents/ui-ux-designer.md' },
  ],

  // Marker block maintained inside AGENTS.md, and the import-only block in a CLAUDE.md
  // the target keeps (lib/merge.js mergeClaudeInstructions).
  markerBegin: '<!-- nogging:begin -->',
  markerEnd: '<!-- nogging:end -->',

  // The one Nogging block of AGENTS.md, in every `ceremony.mode`, and the skills, one source
  // copied under every skill root in every mode (lean-instruction-set TASK-LIS-002; lib/skills.js).
  agentsBlock: 'templates/agents-block.md',
  skills: {
    from: 'templates/skills',
    roots: ['.claude/skills', '.agents/skills'],
  },

  // Rendered systemd units: template -> target basename pattern ({slug} filled in).
  systemd: [
    {
      from: 'templates/systemd/nogg-sync.service.tmpl',
      to: 'systemd/nogg-sync-{slug}.service',
    },
    {
      from: 'templates/systemd/nogg-sync.timer.tmpl',
      to: 'systemd/nogg-sync-{slug}.timer',
    },
    {
      from: 'templates/systemd/nogg-orchestrator.service.tmpl',
      to: 'systemd/nogg-orchestrator-{slug}.service',
    },
    {
      from: 'templates/systemd/nogg-loops.service.tmpl',
      to: 'systemd/nogg-loops-{slug}.service',
    },
    {
      from: 'templates/systemd/nogg-loops.timer.tmpl',
      to: 'systemd/nogg-loops-{slug}.timer',
    },
    {
      from: 'templates/systemd/nogg-nightly.service.tmpl',
      to: 'systemd/nogg-nightly-{slug}.service',
    },
    {
      from: 'templates/systemd/nogg-nightly.timer.tmpl',
      to: 'systemd/nogg-nightly-{slug}.timer',
    },
  ],

  // Rendered units a release no longer renders. Rendered units are not in the installed
  // manifest, so one is unmodified when systemd.js unrender() of its text has the SHA-256 of a
  // template a release shipped; `update` and `init` then remove it, else keep and report it.
  retiredUnits: [
    {
      // The Console's stub unit (t3-remove-console): every templates/systemd/nogg-console.service.tmpl.
      path: 'systemd/nogg-console-{slug}.service',
      templates: [
        '8483f939084ffdffb89447c8a7c4bccdae16f9caaa69136bdef335e5e776ab70',
        '29e9e1074837e29961e77756054bb259008c9762a9435c62e74c930197df15f5',
        '81fb193c591246392d17ba48fabaf6eb427e53fe356122c5c84388c1e6552c12',
        '0c64afc940fba35fb7c8c6ebb089505178f7deca1c931cf9092b9fa5094627ac',
        'f61f6649549fe7c0e9188b54a3eb8287545afe8eedc9e7b0187baae4fdd609b3',
      ],
    },
  ],
};
