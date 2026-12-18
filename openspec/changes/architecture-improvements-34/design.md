## Evidence and scope

`scripts/lib/console_api_attention.py` (417 lines) collects session, ticket, Bead, acceptance, sync and CI items as well as assembling their metadata. Its session reader derives needs-input, blocked and usage-limit items from records and classification. `console/web/waiting-model.js` consumes those items for the phone's waiting view alongside chat. Earlier architecture-improvements-19 through -33 extracted chat presentation and reading, watch transport and comparison, reader framing and the API envelope, not this source reader.

## Decision

Extract only the existing session item collection into `scripts/lib/console_attention_sessions.py`. Keep attention item construction, source aggregation, metadata, ordering and public response in the existing module. Inject dependencies as appropriate rather than introduce a circular import; preserve any existing import/test seams. Keep the same record filtering, 24-hour boundary, classification and signal error fallbacks, decision precedence, validated session and Bead identifiers, redacted blocked detail, timestamps and target construction. Do not change authorization, receipts, chat send, schemas or redaction. No new process or persistent state.

The task is security-tagged because session and Bead identifiers and potentially sensitive blocked details cross the existing boundary. Include the new module in `bin/lib/manifest.js`, `package.json` and the module list in `scripts/package-manifest.test.sh` so installed copies behave like the checkout.

## Verification and risk

Use small in-process tests for live needs-input, blocked and limit precedence, recent versus old ended records, invalid identifiers, classifier and signal failures, redaction and item parity including targets and timestamps. Exercise aggregation through the existing attention suite and a packed install attention read as medium/large tests where existing fixtures support them. Preserve all existing assertions. A regression could hide a waiting session or expose detail, so compare complete item payloads and keep security review; revert the isolated move if parity fails.
