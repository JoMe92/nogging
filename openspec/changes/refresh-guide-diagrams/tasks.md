# Tasks

## 1. Correct the public illustrations

- [ ] TASK-GDR-001 [standard] [~360 loc: one bounded refresh of four existing instructional assets and their references] Correct the four release diagrams and restore accurate README and Pages references.
  Follow design §1–3 and both guide-diagrams requirements after NPG-001. Verify the release, rebuild Quick start, Daily workflow, Communication model and Tool map in the existing brand. Preserve original bytes. Include editable sources, rendered local assets, captions, text equivalents, full-size links and refresh instructions. Update the maintainer claims review. Coordinate the shared homepage with NPG-004. Record rendered evidence and outstanding approval without publishing.
  Tests: small (original hashes, four source and output pairs, valid current image and full-size targets, alt text and pin consistency). Medium (local guide link fixtures and outdated reference rejection). Large (existing local site preview with screenshots at 375 and 1280 widths in both themes and manual pixel, zoom and no-image review, required for final rendering evidence). Check: scripts/docs-site.test.sh, scripts/release-pins.test.sh, scripts/public-tree.test.sh, scripts/docs-site-build.
