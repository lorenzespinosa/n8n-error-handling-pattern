# n8n-error-handling-pattern

When a request fails, should the workflow try again, use a fallback or leave the item for someone to review? These n8n examples show the choices. Start with a [sample failure](payloads/retry-failure.json) and the [record for review](payloads/dead-letter-record.json).

**[Try the offline retry lab](examples/README.md).** Run five fictional order lookups in n8n and see when to stop retrying. The lab uses simulated responses and waits. It ran in n8n 2.48.5 with networking disabled.

**The separate files in `workflows/` are for study only.** The HTTP retry example has known problems with error detection and counting attempts. Read the [limits](#what-is-implemented-and-what-is-not) before adapting them.

## Who it is for

n8n builders who want separate, small workflows they can study or call from their own workflows when an API call fails.

## Workflows

| File | What it does |
|---|---|
| `retry-with-backoff.json` | Intended retry sequence: wait 1, 2 and 4 seconds before routing a failed item for review. See the retry limitations below. |
| `fallback-path.json` | Tries a primary URL, then a fallback URL, then returns a fixed default answer |
| `dead-letter-queue.json` | Writes a failed item to a Google Sheet and posts a Slack alert |
| `audit-logging.json` | Masks emails, phone numbers, SSN and date of birth fields, then writes an audit row to a Google Sheet |
| `production-error-handler.json` | Calls the four workflows above in order through Execute Workflow nodes |

Sample payloads are in `payloads/`. Design notes are in `docs/architecture.md`. Workflow ID variables are in `docs/env-reference.md`.

## What is implemented and what is not

Implemented in the workflow files:

- Nodes for counting retries, waiting and handing off failed items in `retry-with-backoff.json`.
- Primary, fallback and default answers in `fallback-path.json`.
- Masking of common email and US phone formats, and of fields whose names contain `ssn`, `social_security`, `dob` or `date_of_birth`.
- All workflows ship inactive. No keys are stored in the files.

Not implemented or not verified, check before use:

- **Not run in n8n.** The files in `workflows/` were checked for valid JSON and placeholder values only. They were not imported or run here.
- **Error detection in the retry loop.** The HTTP Request node uses "continue on fail". A failed call then returns an item with an `error` field and no `statusCode`, but the "Check for Error" node only checks `statusCode >= 400`. Read the output in n8n and change the check so failures really reach the retry branch.
- **Retry counter.** "Set Retry Count" reads `retryCount` from the HTTP response item, where it no longer exists. Read it from the earlier node instead (for example `$('Initialize Retry Count')`), or the count will not go up as expected.
- **Masking is partial.** Names, addresses and other free text are not masked. Do not log data you are not allowed to keep.
- **URLs from the request.** `fallback-path.json` takes `primary_url` and `fallback_url`, and `retry-with-backoff.json` takes `endpoint`, from the incoming data. Fix the URLs before exposing a webhook, or any caller can make n8n fetch any URL.
- **Workflow IDs.** `production-error-handler.json` reads the sub-workflow IDs from environment variables. Set them after import.

## Prerequisites

- An n8n instance (self-hosted or cloud)
- Google Sheets and Slack credentials for the dead-letter and audit workflows

## Quick start

Check the files (these commands were run):

```bash
git clone https://github.com/lorenzespinosa/n8n-error-handling-pattern.git
cd n8n-error-handling-pattern
for f in workflows/*.json payloads/*.json; do python3 -m json.tool "$f" > /dev/null || echo "Invalid JSON: $f"; done
grep -n '"active": true' workflows/*.json || echo "all workflows inactive"
```

Expected: no "Invalid JSON" lines and `all workflows inactive`.

Import into n8n (not run here):

1. Import the four single-pattern workflows and note each workflow ID.
2. Set `RETRY_WORKFLOW_ID`, `FALLBACK_WORKFLOW_ID`, `DEAD_LETTER_WORKFLOW_ID` and `AUDIT_WORKFLOW_ID` (see `docs/env-reference.md`).
3. Import `production-error-handler.json`.
4. Attach Google Sheets and Slack credentials and set your sheet IDs.
5. Every Webhook node requires Header Auth. Create one Header Auth credential (for example header `X-Webhook-Token` with a long random value) and attach it to each Webhook node. Requests without the header get 403.
6. Fix the retry checks listed above, then test with the files in `payloads/` while the workflows are inactive.

## Safe use

- Have a person review the dead-letter sheet before items are retried or deleted.
- Restrict who can open the audit and dead-letter sheets. They can hold personal data even after masking.
- Keep keys in n8n credentials, never in the workflow JSON.
- Add your own alert for failures of these workflows themselves.

## Running tests

There is no test suite. CI (`.github/workflows/validate-json.yml`) checks on every push and pull request that each JSON file parses, that no file holds an API key, token or instance ID field, and that no workflow is active. The commands in the quick start run the same JSON and active checks locally.

## Related projects

- [n8n-ai-agent-delegator](https://github.com/lorenzespinosa/n8n-ai-agent-delegator): a routing example. Not wired into these files.

## License

MIT, see [LICENSE](LICENSE).

## Implementation and support

[Discuss a similar workflow](https://lorenzespinosa.com/#final-h). Please leave out client names, matter details and confidential information.
