# n8n-error-handling-pattern

When a request fails, should the workflow try again, use a fallback or leave the item for someone to review? These n8n examples show the choices. Start with a [sample failure](payloads/retry-failure.json) and the [record for review](payloads/dead-letter-record.json).

**[Try the offline retry lab](examples/README.md).** Run five fictional order lookups in n8n and see when to stop retrying. The lab uses simulated responses and waits. It ran in n8n 2.48.5 with networking disabled.

**Try it without n8n.** Run `node --test test/retry-workflow.test.mjs` with Node.js 24 from this checkout. A 400 stops after one request. Four 503 responses use the full 1, 2 and 4 second schedule and leave one item for review. The test follows the exported workflow with simulated responses and waits.

**The separate files in `workflows/` are for study only.** Read the [limits](#what-is-implemented-and-what-is-not) before adapting them.

## Who it is for

n8n builders who want separate, small workflows they can study or call from their own workflows when an API call fails.

## Workflows

| File | What it does |
|---|---|
| `retry-with-backoff.json` | One initial request and up to three retries after 1, 2 and 4 seconds. A fourth failure produces a review item. |
| `fallback-path.json` | Tries a primary URL, then a fallback URL, then returns a fixed default answer |
| `dead-letter-queue.json` | Writes a failed item to a Google Sheet and posts a Slack alert |
| `audit-logging.json` | Masks emails, phone numbers, SSN and date of birth fields, then writes an audit row to a Google Sheet |
| `production-error-handler.json` | Calls the four workflows above in order through Execute Workflow nodes |

Sample payloads are in `payloads/`. Design notes are in `docs/architecture.md`. Workflow ID variables are in `docs/env-reference.md`.

## What is implemented and what is not

Implemented in the workflow files:

- `retry-with-backoff.json` handles one lookup per execution. **Retry Decision** restores the original payload and counts its own runs (`$runIndex`). A numeric 2xx status succeeds unless the response or body contains an `error` field, or the body reports `success: false`.
- Retry only a transport error without a status, HTTP 408, 429 or 5xx. Other failures go straight to review. **Route to Dead Letter** returns the original payload and retry count. It does not write to a queue.
- Primary, fallback and default answers in `fallback-path.json`.
- Masking of common email and US phone formats, and of fields whose names contain `ssn`, `social_security`, `dob` or `date_of_birth`.
- All workflows ship inactive. No keys are stored in the files.

Not implemented or not verified, check before use:

- **Runtime checks.** In an isolated n8n 2.48.5 instance, a JSON POST to the webhook triggered a GET to the configured local service. A 429 led to a second GET about one second later, which returned 200. Neither GET sent a body. In separate runs with a manual trigger, four 503 responses led to review after waits of about 1, 2 and 4 seconds. No external services or other workflows were tested.
- **Lookup target.** Set the URL in **HTTP Request** to your own test service before running it. The `.invalid` placeholder is not a working API. A webhook POST supplies the data to keep for review, not the lookup address. Every attempt uses the configured GET without a request body.
- **Retry policy.** Unlike the offline lab, the HTTP example also retries 408 and 429. Its fixed waits do not follow `Retry-After`. Adapt the policy to the API before use. Retry only operations safe to repeat. This example keeps the original payload for review, not as an outgoing request body.
- **Masking is partial.** Names, addresses and other free text are not masked. Do not log data you are not allowed to keep.
- **Fallback URLs.** Configure fixed test URLs for `fallback-path.json` before using it. This separate example expects `primary_url` and `fallback_url` values.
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

1. Import the four single-pattern workflows and note each workflow ID. Set the retry workflow’s **HTTP Request** URL to a test lookup you control.
2. Set `RETRY_WORKFLOW_ID`, `FALLBACK_WORKFLOW_ID`, `DEAD_LETTER_WORKFLOW_ID` and `AUDIT_WORKFLOW_ID` (see `docs/env-reference.md`).
3. Import `production-error-handler.json`.
4. Attach Google Sheets and Slack credentials and set your sheet IDs.
5. Every Webhook node requires Header Auth. Create one Header Auth credential (for example header `X-Webhook-Token` with a long random value) and attach it to each Webhook node. Requests without the header get 403.
6. Check the limits above and use synthetic data in an isolated test environment. Inactive workflows can still make requests when run manually.

## Safe use

- Have a person review the dead-letter sheet before items are retried or deleted.
- Restrict who can open the audit and dead-letter sheets. They can hold personal data even after masking.
- Keep keys in n8n credentials, never in the workflow JSON.
- Add your own alert for failures of these workflows themselves.

## Running tests

Run `node --test test/*.test.mjs` with Node.js 24. The offline tests cover the lab and execute the HTTP workflow's Code nodes with synthetic items, following the exported branches and recording planned waits. They do not start n8n, send requests or sleep. CI (`.github/workflows/validate-json.yml`) checks JSON syntax, selected credential fields and activation flags separately.

## Related projects

- [n8n-ai-agent-delegator](https://github.com/lorenzespinosa/n8n-ai-agent-delegator): a routing example. Not wired into these files.

## License

MIT, see [LICENSE](LICENSE).

## Implementation and support

[Discuss a similar workflow](https://lorenzespinosa.com/#contact). Please leave out client names, matter details and confidential information.
