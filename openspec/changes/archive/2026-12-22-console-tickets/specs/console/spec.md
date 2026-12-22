## MODIFIED Requirements

### Requirement: Requests are checked before they are served

The Console SHALL refuse a request whose `Host` does not name the bound address and port exactly, or
whose `Origin`, when present, does not match it. It SHALL accept only `GET` and `HEAD`, plus `POST` on
the login endpoint with a JSON body and a matching `Origin`, plus `POST` on a named action endpoint
`/api/v1/actions/<name>` with a JSON body, a matching `Origin`, a logged-in session and a valid CSRF
token. It SHALL bound request size, header count, concurrent connections and request time, and limit
failed logins.

#### Scenario: A rebinding attack is refused

- **WHEN** a request to the loopback Console carries `Host: evil.example:7480`
- **THEN** the answer is 421 or 400 and holds no data

#### Scenario: A cross-site login is refused

- **WHEN** a login `POST` carries `Origin: https://evil.example`
- **THEN** it is refused and no cookie is set

#### Scenario: Other methods are refused

- **WHEN** a client sends `DELETE /api/v1/sessions`
- **THEN** the answer is 405

#### Scenario: A POST elsewhere is refused

- **WHEN** a logged-in client sends `POST /api/v1/sessions` with a JSON body and a matching `Origin`
- **THEN** the answer is 405 and no process starts
