## ADDED Requirements

### Requirement: Conversations that have not ended come first

The bounded read of each conversation's newest agent message and the conversation selector SHALL order conversations whose session has not ended before conversations whose session has ended, keeping the role order and the newest start within each part. A session SHALL count as ended when its record has an end time or a terminal lifecycle state. The read's bounds SHALL stay unchanged. The selector SHALL show ended conversations as a separate group after the others.

#### Scenario: Many ended Planner sessions and one running Lead

- **WHEN** more ended Planner sessions exist than the read's bound and one Lead session is running
- **THEN** the running Lead's conversation is within the bounded read and can be marked unread
- **AND** the selector lists it before every ended conversation

#### Scenario: An ended conversation is opened by a link

- **WHEN** the owner opens an ended conversation through a direct link
- **THEN** it opens and is shown as selected, in the ended group
