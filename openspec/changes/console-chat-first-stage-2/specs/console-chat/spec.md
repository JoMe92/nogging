## ADDED Requirements

### Requirement: An open ask is pinned above the conversation's composer

The conversation of a Lead whose question can be answered from the Console SHALL show the same
question card as Wartet auf dich, pinned above the composer until it is answered or gone. The
conversation of a Pi planner with a waiting public-search request SHALL show that request's card the
same way. A question that waits for a terminal dialog SHALL keep its existing question line.

#### Scenario: A blocked Lead's conversation

- **WHEN** the owner opens the conversation of a Lead whose question is answerable
- **THEN** the question card is shown above the composer
- **AND** once the answer's receipt arrives the controls give way to the receipt

#### Scenario: The requesting Pi planner

- **WHEN** a Pi planner session has a waiting search request and its conversation is open
- **THEN** the search card is shown above the composer with Freigeben and Ablehnen…

### Requirement: A pinned card shares its Wartet card's draft and requests

A pinned card and the Wartet card for the same ask SHALL share one unsent draft and SHALL post the
same requests. A pinned card SHALL never send through the chat composer.

#### Scenario: One draft in two places

- **WHEN** the owner types part of an answer on the pinned card and then opens Wartet auf dich
- **THEN** the Wartet card for that Lead shows the same unsent text

#### Scenario: The composer stays separate

- **WHEN** the owner answers on a pinned card
- **THEN** no chat-send request is made and the composer's own draft is unchanged

### Requirement: A composer prefill never sends

The Console SHALL hand a text to the orchestrator composer, or to a new planner draft's composer,
only as the field's value. A prefill SHALL be cleaned of control and format characters, keep line
breaks, be at most 2000 characters, be taken once and be dropped after two minutes. It SHALL never be
rendered as markup, never post, and never replace typed text. The composer's send rules SHALL stay
unchanged.

#### Scenario: A prefilled orchestrator composer

- **WHEN** a card or the "+" sheet prefills the orchestrator composer and opens `#/chat`
- **THEN** the composer shows the text as its value and no chat-send request is made
- **AND** only the owner's tap on send posts it, with the unchanged send checks

#### Scenario: Markup in a prefill

- **WHEN** a prefill contains `<img src=x onerror=alert(1)>`
- **THEN** the composer shows those characters as text and no element is created

#### Scenario: The owner is already typing

- **WHEN** the composer already holds text and a prefill arrives
- **THEN** the text stays, and the prefill is offered behind one explicit tap

#### Scenario: A stale prefill

- **WHEN** a prefill is older than two minutes when the composer mounts
- **THEN** it is dropped and the composer stays empty
