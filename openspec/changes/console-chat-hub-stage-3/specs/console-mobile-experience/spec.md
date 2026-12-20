## MODIFIED Requirements

### Requirement: The "+" sheet uses only existing writes

Idee merken SHALL create a private planner draft. Ticket anlegen SHALL post `ticket.create` inline,
with optional type and priority. Mit Planer ausarbeiten SHALL create a draft and open it with the
text unsent in its composer. Nur fragen SHALL only prefill the orchestrator's composer, or a new
private Pi planner draft's composer, with a research request, and SHALL send nothing. Neue Sitzung
starten SHALL, after one explicit confirmation that names agent and tier, post one audited
`session.start` action. That action SHALL start one Planner session through `nogg session launch
--role planning` with the chosen agent and `--tier`, on the planning role's normal profile and never
with `--full-access`, and SHALL send the text as its first message. It SHALL be refused while
`console.max_chat_sessions` Console-started sessions are live, and a repeated idempotency key SHALL
launch nothing more. The sheet SHALL offer an agent only when its capabilities read has no error and
the host's routing file lists it for the planning role at the chosen tier, and the route SHALL refuse
any other agent before it issues a grant.

#### Scenario: Nur fragen never sends

- **WHEN** the owner types a question, chooses Nur fragen › Orchestrator and taps Weiter
- **THEN** the orchestrator conversation opens with the composer's value set to the research
  request
- **AND** no chat-send request is made

#### Scenario: Mit Planer ausarbeiten

- **WHEN** the owner chooses Mit Planer ausarbeiten and taps Weiter
- **THEN** one draft is created and opened with the text unsent in its composer, and no turn is sent

#### Scenario: A Codex session next to the orchestrator

- **WHEN** the routing file lists Codex for the planning role, and the owner types a topic, chooses
  Neue Sitzung starten with Codex and standard, taps Weiter and confirms
- **THEN** one Planner session starts on Codex with `--tier standard` and no `--full-access`
- **AND** its conversation opens with the topic as the first message, and the switcher lists it
  under Planer

#### Scenario: A runtime the host does not list for planning

- **WHEN** the routing file lists only Claude for the planning role and the capabilities read shows
  Codex and Pi ready
- **THEN** the sheet offers Claude only
- **AND** a hand-posted `session.start` for Codex is refused with `agent_not_listed` and no grant is
  issued

#### Scenario: No planning routing at all

- **WHEN** the routing file is absent, invalid or lists no planning entry
- **THEN** the sheet offers no agent and says that no runtime is released for planning on the host

#### Scenario: The cap is reached

- **WHEN** two Console-started sessions are live and `console.max_chat_sessions` is 2
- **THEN** the start is refused with a reason and nothing is launched

## ADDED Requirements

### Requirement: The "+" sheet reports a start in the owner's words

While Neue Sitzung starten runs, the sheet SHALL say that the start can take a minute. It SHALL show
every refusal as a German sentence chosen by the refusal's code, never the server's own text, with a
generic sentence for an unknown code. A start whose first message was not delivered SHALL keep the
sheet open, say so, link the new conversation and keep the text. The sheet SHALL open the new
conversation only if it is still open when the start ends. A disabled Weiter SHALL name what is
missing.

#### Scenario: A refusal

- **WHEN** the start is refused with the code `agent_not_ready` or `cap_reached`
- **THEN** the sheet shows the German sentence for that code and no server text

#### Scenario: The first message was not delivered

- **WHEN** the session started and the result says its first message failed
- **THEN** the sheet stays open with a line that the session runs and the text was not delivered
- **AND** it links the conversation and keeps the text, and nothing is sent again

#### Scenario: The sheet was closed meanwhile

- **WHEN** the owner closes the sheet while a start runs and the start then ends
- **THEN** the page does not change, and the session is listed in the conversation switcher
