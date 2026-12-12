# Tasks

Use design.md for the example, release boundary, test policy and dependency table.
All deliverables are reviewed in Git. Publication and live profile changes require
a separate owner decision. Keep working copy and test data free of private content.

## 1. Explain and demonstrate the released product

- [ ] TASK-NPG-001 [standard] [~0 loc: README and release claims documentation only] Give the README a verifiable first task and an accurate public promise.
  Follow design §1. Check the latest stable tag, document a dated capability and source table for maintainers, then use one sample change in the introduction, Quick Guide and everyday flow. Preserve banner, order, safety, anchors, GitHub pins, prerequisites and restricted versus trusted outcomes. Check comparison claims and diagram accuracy. Record the tag and reviewed anchors in the evidence note.
  Tests: none (documentation only, verify the pinned commands and anchors with the existing checks and manual read-through). Check: scripts/release-pins.test.sh, scripts/package-publication.test.sh, scripts/security-docs.test.sh.

- [ ] TASK-NPG-002 [standard] [~0 loc: navigation and guides only] Lead owners, operators, newcomers and contributors through the same documented example.
  Follow design §2. Align docs/README.md, Getting started, First change, guides and relevant glossary and recovery links. Add expected outputs, one failure and recovery, Console actions with CLI alternatives, permissions and support boundaries. Preserve the six sections, durable links and copied-doc reachability. Verify each path from a fresh reader's perspective.
  Tests: none (documentation only, follow the four routes manually and check offline targets). Check: scripts/docs-site.test.sh, scripts/runtime-guidance-docs.test.sh, scripts/security-docs.test.sh, scripts/package-manifest.test.sh.

- [ ] TASK-NPG-003 [standard] [~0 loc: static tour, captions and reviewed captures only] Demonstrate a tagged release in a short reproducible and accessible product tour.
  Follow design §3. Use the documented sample in an isolated fixture. Capture and sanitise three real states including a failure or decision, identify the tag and source, strip metadata, review pixels and supply alt text, text steps and a recapture recipe. Wire the Guides entry and navigation. Withhold unverifiable assets and report any blocker.
  Tests: none (static content, review images, captions, no-image reading order, privacy and working routes manually). Check: scripts/docs-site.test.sh, scripts/public-tree.test.sh, scripts/docs-site-build.

- [ ] TASK-NPG-004 [standard] [~320 loc: bounded change to the existing Jekyll home and styles] Make the landing page lead to installation and the verified tour on desktop and phone.
  Follow design §3. Update index, home layout, local theme and metadata with two clear paths, the existing tagline, pinned command and evidence. Keep search, support links, accessible copy controls, diagrams and local assets. Preserve the current Pages pipeline and privacy model. Check narrow view, focus, reduced motion and both themes.
  Tests: small (local link targets, metadata, accessible labels and no remote assets). Medium (rendered example navigation and theme controls in the existing local harness). Check: scripts/docs-site.test.sh, scripts/release-pins.test.sh, scripts/docs-site-build.

- [x] TASK-NPG-005 [standard] [~0 loc: maintainer communications draft only] Prepare the GitHub profile, social card, release copy and demo for owner review.
  Follow design §4. Use the verified claims to draft an About line, topic and homepage recommendations, card review and alt text, short and long copy, demo script, asset list, support links and rollback instructions in repository-only maintainer material. Clearly mark proposals, audience, proof and owner decisions. Do not post, publish or change external settings.
  Tests: none (draft copy only, manually verify claim links, asset rights and exclusion from site and installed outputs). Check: scripts/public-tree.test.sh, scripts/docs-site.test.sh, scripts/package-manifest.test.sh.

## 2. Verify and maintain the story

- [ ] TASK-NPG-006 [complex] [~230 loc: focussed local verification and unsigned acceptance report] Verify the public journey across README, Pages and installed guides before promotion.
  Follow design §4. Close uncovered pin, command, metadata, consumer-link and privacy gaps with offline checks. Add the repeatable maintainer checklist and verify the journey with a fresh local fixture, release build and site preview. Record dated unsigned evidence for both viewports and themes, accessibility, blocked checks and outstanding owner decisions. No external publication.
  Tests: small (changed pin, broken local target, private sample and missing proof). Medium (temporary consumer tree and release fixture). Large (existing local site build with screenshots and accessibility checks where supported, required for final rendered proof). Check: scripts/docs-site.test.sh, scripts/release-pins.test.sh, scripts/package-manifest.test.sh, scripts/docs-site-build.

- [ ] TASK-NPG-007 [standard] [~0 loc: workspace candidate guide and promotion checklist only] Prepare a separate Planner workspace guide after candidate acceptance evidence exists.
  Follow design §5 after NCW-032. Trace the candidate journey from private planning and research to release, intervention, review and recovery. Identify prerequisites, actual capabilities, missing proof and replacement assets. Keep the candidate outside published and installed docs. Give the owner a tag-specific promotion checklist with sign-off left blank.
  Tests: none (documentation only, manually cross-check each claim with the candidate build and unsigned report and verify exclusion). Check: scripts/docs-site.test.sh, scripts/public-tree.test.sh, scripts/package-manifest.test.sh.
