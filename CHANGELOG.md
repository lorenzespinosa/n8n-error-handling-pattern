# Changelog

All notable changes to n8n-error-handling-pattern are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.0.0/)
Versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html)

## [Unreleased]

### Security
- Every Webhook node now requires Header Auth. Before this, anyone who knew a webhook URL could forge audit entries and dead-letter rows. Attach a Header Auth credential to each Webhook node after import.
- CI fails when a Webhook node has no authentication.
- Audit and dead-letter rows are appended, never updated, and their IDs use the n8n execution ID. Before this, IDs only ran 1-999 per day, so a new row could overwrite an older one.
- Audit and dead-letter values are written to Google Sheets as raw text, so a value that starts with `=` is not run as a formula.

### Changed
- README now lists what is implemented and what is not, including two retry loop issues to fix before use, and the checks that were run.
- Clarified that the workflows are examples, corrected queue/masking descriptions, and removed unsupported production and client-result claims.

## [0.1.0] - 2024-08-15

### Added
- Initial repository scaffold with MIT license, CONTRIBUTING.md, and issue templates
- GitHub Actions CI for JSON validation (credential leak detection, active flag check)
- Stale issue bot configuration (auto-close after 30 days)
- `.gitignore` blocking credential files and n8n instance metadata
- README shell with architecture diagram placeholder
- Repository structure: `workflows/`, `payloads/`, `docs/`
