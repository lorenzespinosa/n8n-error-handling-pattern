# When should an order lookup stop retrying?

Import `retry-lab.json` into a local test instance of n8n and select **Execute workflow**. Open **Retry Decision** to inspect the five results. No webhook, connected account or network request is needed. Or run `node --test test/retry-lab.test.mjs` from the project root with Node.js 24.

| Fictional lookup | Attempts | Planned waits (seconds) | Result |
| --- | ---: | --- | --- |
| Available immediately | 1 | None | Success |
| Service unavailable, then available | 2 | 1 | Success |
| Connection error, service unavailable, then available | 3 | 1, 2 | Success |
| Service unavailable four times | 4 | 1, 2, 4 | Review |
| Bad request | 1 | None | Review |

Each lookup has its own attempt counter. A transport error without an HTTP status isn't a successful lookup. A 400 response stops immediately so a person can correct the request. The last attempt never schedules another wait.

**Scope:** The workflow runs inside n8n, but the responses and wait times are simulated. The output is a decision, not a real queue, alert or payment. This example uses a simplified policy for read-only lookups. It is separate from `workflows/retry-with-backoff.json` and does not fix or validate that HTTP workflow. Do not blindly repeat writes after timeouts.
