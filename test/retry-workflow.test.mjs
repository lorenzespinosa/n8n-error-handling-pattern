import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const workflow = JSON.parse(
  await readFile(new URL('../workflows/retry-with-backoff.json', import.meta.url), 'utf8'),
);
const nodes = Object.fromEntries(workflow.nodes.map(node => [node.name, node]));
const payload = { id: 'lookup-1', retryCount: 90, endpoint: 'ignored' };

// Follow the exported edges for one item. HTTP replaces the item; Wait only records a delay.
function lookup(responses) {
  const history = {};
  const waits = [];
  const requests = [];
  let item = { json: { headers: {}, params: {}, query: {}, body: payload } };
  let name = 'Webhook Trigger';
  for (let step = 0; step < 50; step++) {
    const { type, parameters: p } = nodes[name];
    const context = {
      $input: { first: () => structuredClone(item) },
      $runIndex: history[name]?.length ?? 0,
      $: source => ({ first: (branch, run) => {
        assert.equal(branch, 0);
        return structuredClone(history[source][run]);
      } }),
    };
    const evaluate = value => typeof value === 'string' && value.startsWith('={{')
      ? vm.runInNewContext(value.slice(3, -2), { $json: item.json }, { timeout: 1000 })
      : value;
    let output = 0;
    switch (type) {
      case 'n8n-nodes-base.webhook':
      case 'n8n-nodes-base.noOp':
        break;
      case 'n8n-nodes-base.httpRequest':
        assert.equal(p.url, 'https://lookup.example.invalid/orders/sample');
        requests.push(item.json);
        assert.ok(requests.length <= responses.length, 'unexpected extra attempt');
        item = { json: structuredClone(responses[requests.length - 1]) };
        break;
      case 'n8n-nodes-base.code': {
        assert.equal(p.mode, 'runOnceForAllItems');
        const result = vm.runInNewContext(`(() => {\n${p.jsCode}\n})()`, context, { timeout: 1000 });
        assert.equal(result.length, 1);
        item = structuredClone(result[0]);
        break;
      }
      case 'n8n-nodes-base.if': {
        const [condition] = p.conditions.string;
        assert.equal(condition.operation, 'equal');
        output = evaluate(condition.value1) === condition.value2 ? 0 : 1;
        break;
      }
      case 'n8n-nodes-base.wait':
        assert.equal(p.unit, 'seconds');
        waits.push(evaluate(p.amount));
        break;
      default:
        assert.fail(`Unexpected node: ${name}`);
    }
    (history[name] ??= []).push(item);
    const edges = workflow.connections[name]?.main[output];
    if (!edges) return { terminal: name, result: item.json, waits, requests };
    assert.equal(edges.length, 1);
    name = edges[0].node;
  }
  assert.fail('retry loop did not terminate');
}

test('the configured GET keeps the webhook body as data, not request settings', () => {
  const run = lookup([{ statusCode: 200, body: { found: true } }]);
  assert.equal(nodes['Webhook Trigger'].parameters.httpMethod, 'POST');
  assert.deepEqual(run.requests, [{ original_payload: payload, retryCount: 0, maxRetries: 3 }]);
  assert.deepEqual(run.result.original_payload, payload);
});

test('a continued error without a status retries the original lookup before success', () => {
  const run = lookup([{ error: 'timeout' }, { statusCode: 200, body: { found: true } }]);
  assert.deepEqual(run.waits, [1]);
  assert.deepEqual(run.requests.map(item => item.retryCount), [0, 1]);
  for (const request of run.requests) {
    assert.deepEqual(request.original_payload, payload);
    assert.equal(Object.hasOwn(request, 'endpoint'), false);
  }
  assert.equal(run.terminal, 'Success - Pass Through');
  assert.equal(run.result.status, 'success');
  assert.equal(run.result.retryCount, 1);
});

test('four failures spend exactly three retries, then stop with the original payload', () => {
  const run = lookup(Array(4).fill({ statusCode: 503 }));
  assert.deepEqual(run.requests.map(item => item.retryCount), [0, 1, 2, 3]);
  assert.deepEqual(run.waits, [1, 2, 4]);
  assert.equal(run.terminal, 'Route to Dead Letter');
  assert.equal(run.result.dead_letter, true);
  assert.equal(run.result.retries_exhausted, 3);
  assert.deepEqual(run.result.original_payload, payload);
  assert.match(run.result.last_error, /503/);
});

test('a clean 2xx on the first or last attempt succeeds without another wait', () => {
  const immediate = lookup([{ statusCode: 204 }]);
  assert.equal(immediate.result.status, 'success');
  assert.equal(immediate.result.retryCount, 0);
  assert.deepEqual(immediate.waits, []);

  const run = lookup([
    { statusCode: 429, retryCount: 99, maxRetries: 0, endpoint: 'wrong-target' },
    { error: { message: 'connection reset' } },
    { statusCode: 503, body: { retryCount: 0, original_payload: {} } },
    { statusCode: 200, body: { found: true } },
  ]);
  assert.deepEqual(run.waits, [1, 2, 4]);
  assert.equal(run.result.status, 'success');
  assert.equal(run.result.retryCount, 3);
  assert.deepEqual(run.result.original_payload, payload);
  assert.deepEqual(run.result.response, { found: true });
});

test('repeated transport errors cannot turn into a success or extend the schedule', () => {
  const run = lookup(Array(4).fill({ error: 'timeout', maxRetries: 100, waitSeconds: 999 }));
  assert.deepEqual(run.waits, [1, 2, 4]);
  assert.equal(run.result.dead_letter, true);
  assert.equal(run.result.retries_exhausted, 3);
  assert.match(run.result.last_error, /transport/i);
});

test('a bad request or an explicit failure in a successful response stops immediately', () => {
  for (const reply of [{ statusCode: 400 }, { statusCode: 404 }, { statusCode: 422 },
    { statusCode: 200, body: { success: false } }]) {
    const run = lookup([reply]);
    assert.equal(run.terminal, 'Route to Dead Letter');
    assert.equal(run.requests.length, 1);
    assert.deepEqual(run.waits, []);
    assert.deepEqual(run.result.original_payload, payload);
  }
});

test('unknown responses and errors inside 2xx responses go straight to review', () => {
  for (const response of [
    {}, { statusCode: '200' }, { statusCode: 200.5 }, { statusCode: 302 }, { statusCode: 600 },
    { statusCode: 200, error: 'lookup failed' },
    { statusCode: 200, body: { error: { message: 'lookup failed' } } },
  ]) {
    const run = lookup([response]);
    assert.equal(run.terminal, 'Route to Dead Letter');
    assert.equal(run.result.retries_exhausted, 0);
    assert.deepEqual(run.waits, []);
  }
});

test('inactive graph checks every response, loops only after Wait and stops at both terminals', () => {
  assert.equal(workflow.active, false);
  const http = nodes['HTTP Request'];
  assert.equal(http.typeVersion, 1);
  assert.equal(http.parameters.requestMethod, 'GET');
  assert.equal(Object.hasOwn(http.parameters, 'method'), false);
  assert.equal(http.continueOnFail, true);
  assert.equal(http.parameters.options.fullResponse, true);
  assert.equal(http.parameters.options.ignoreResponseCode, true);
  const paths = {
    'Webhook Trigger': ['Initialize Retry Count'],
    'Initialize Retry Count': ['HTTP Request'],
    'HTTP Request': ['Retry Decision'],
    'Retry Decision': ['Successful?'],
    'Successful?': ['Success - Pass Through', 'Should Retry?'],
    'Should Retry?': ['Backoff Wait', 'Route to Dead Letter'],
    'Backoff Wait': ['HTTP Request'],
  };
  const connections = {};
  for (const [source, targets] of Object.entries(paths)) {
    connections[source] = { main: targets.map(node => [{ node, type: 'main', index: 0 }]) };
  }
  assert.deepEqual(workflow.connections, connections);
});
