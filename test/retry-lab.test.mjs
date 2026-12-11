import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const workflow = JSON.parse(
  await readFile(new URL('../examples/retry-lab.json', import.meta.url), 'utf8'),
);

const fixtureNode = workflow.nodes.find((node) => node.name === 'Order Lookup Fixtures');
const decisionNode = workflow.nodes.find((node) => node.name === 'Retry Decision');

function executeCodeNode(node, inputs = []) {
  const $input = {
    all: () => inputs.map((item) => ({ json: structuredClone(item.json) })),
  };
  const script = new vm.Script(`(() => { "use strict";\n${node.parameters.jsCode}\n})()`, {
    filename: `${node.name}.js`,
  });
  const result = script.runInNewContext({ $input }, { timeout: 1_000 });

  // Normalize cross-realm results so strict deep equality uses local prototypes.
  return JSON.parse(JSON.stringify(result));
}

function decide(responses, id = 'test-case') {
  const output = executeCodeNode(decisionNode, [{ json: { id, responses } }]);
  assert.equal(output.length, 1);
  return output[0].json;
}

test('workflow is an inactive three-node n8n 2.48.5 Code v2 lab', () => {
  assert.equal(workflow.id, 'RetryLabExample1');
  assert.equal(workflow.active, false);
  assert.deepEqual(
    workflow.nodes.map((node) => node.name),
    ['Manual Trigger', 'Order Lookup Fixtures', 'Retry Decision'],
  );
  assert.deepEqual(
    workflow.nodes.map((node) => node.type),
    [
      'n8n-nodes-base.manualTrigger',
      'n8n-nodes-base.code',
      'n8n-nodes-base.code',
    ],
  );
  assert.deepEqual(
    workflow.nodes.map((node) => node.typeVersion),
    [1, 2, 2],
  );
  for (const node of [fixtureNode, decisionNode]) {
    assert.equal(node.parameters.mode, 'runOnceForAllItems');
    assert.equal(typeof node.parameters.jsCode, 'string');
    assert.doesNotMatch(
      node.parameters.jsCode,
      /\b(?:fetch|XMLHttpRequest|setTimeout|setInterval|setImmediate)\s*\(|Atomics\s*\.\s*wait|\brequire\s*\(/,
    );
  }
});

test('workflow has only the manual-trigger to fixture to decision path', () => {
  assert.deepEqual(Object.keys(workflow.connections), [
    'Manual Trigger',
    'Order Lookup Fixtures',
  ]);
  assert.deepEqual(workflow.connections['Manual Trigger'].main, [[
    { node: 'Order Lookup Fixtures', type: 'main', index: 0 },
  ]]);
  assert.deepEqual(workflow.connections['Order Lookup Fixtures'].main, [[
    { node: 'Retry Decision', type: 'main', index: 0 },
  ]]);
  assert.equal(workflow.connections['Retry Decision'], undefined);
  assert.equal(
    workflow.nodes.some((node) => /webhook|httpRequest|wait|executeWorkflow/i.test(node.type)),
    false,
  );
});

test('five deterministic order fixtures produce the required outcomes', () => {
  const fixtures = executeCodeNode(fixtureNode);
  assert.equal(fixtures.length, 5);
  assert.equal(new Set(fixtures.map((item) => item.json.id)).size, 5);

  const results = executeCodeNode(decisionNode, fixtures).map((item) => item.json);
  assert.deepEqual(results, [
    {
      id: 'order-immediate-200',
      outcome: 'success',
      attempts: 1,
      waits: [],
      statusTrace: [200],
      reason: 'HTTP 200 succeeded on attempt 1.',
    },
    {
      id: 'order-503-then-200',
      outcome: 'success',
      attempts: 2,
      waits: [1],
      statusTrace: [503, 200],
      reason: 'HTTP 200 succeeded on attempt 2.',
    },
    {
      id: 'order-transport-503-200',
      outcome: 'success',
      attempts: 3,
      waits: [1, 2],
      statusTrace: [null, 503, 200],
      reason: 'HTTP 200 succeeded on attempt 3.',
    },
    {
      id: 'order-four-503s-review',
      outcome: 'review',
      attempts: 4,
      waits: [1, 2, 4],
      statusTrace: [503, 503, 503, 503],
      reason: 'Attempt cap of 4 reached with retryable failures; manual review.',
    },
    {
      id: 'order-400-review',
      outcome: 'review',
      attempts: 1,
      waits: [],
      statusTrace: [400],
      reason: 'HTTP 400 is neither a 2xx success nor a retryable 5xx failure; manual review after attempt 1.',
    },
  ]);
});

test('a fourth-attempt 200 succeeds with no wait after the final attempt', () => {
  assert.deepEqual(decide([{ status: 503 }, { status: 503 }, { status: 503 }, { status: 204 }]), {
    id: 'test-case',
    outcome: 'success',
    attempts: 4,
    waits: [1, 2, 4],
    statusTrace: [503, 503, 503, 204],
    reason: 'HTTP 204 succeeded on attempt 4.',
  });
});

test('a transport error has a null status and is never itself a success', () => {
  const result = decide([
    { error: 'fictional connection reset' },
    { error: 'fictional timeout' },
    { error: 'fictional unreachable host' },
    { error: 'fictional closed socket' },
  ]);
  assert.deepEqual(result, {
    id: 'test-case',
    outcome: 'review',
    attempts: 4,
    waits: [1, 2, 4],
    statusTrace: [null, null, null, null],
    reason: 'Attempt cap of 4 reached with retryable failures; manual review.',
  });
});

test('an error field vetoes a 2xx response without retrying', () => {
  const result = decide([{ status: 200, error: 'fictional upstream failure' }]);
  assert.equal(result.outcome, 'review');
  assert.equal(result.attempts, 1);
  assert.deepEqual(result.waits, []);
  assert.deepEqual(result.statusTrace, [200]);
  assert.match(result.reason, /error field/);
  assert.match(result.reason, /manual review/);
});

test('missing, malformed, and unknown responses fail closed', () => {
  const cases = [
    { responses: [], trace: [null], reason: /Missing response/ },
    { responses: [null], trace: [null], reason: /Malformed or unknown response/ },
    { responses: ['not a response'], trace: [null], reason: /Malformed or unknown response/ },
    { responses: [{}], trace: [null], reason: /Malformed or unknown response/ },
    { responses: [{ status: '200' }], trace: [null], reason: /Malformed or unknown response/ },
    { responses: [{ status: 999 }], trace: [999], reason: /Malformed or unknown response/ },
    { responses: [{ status: 302 }], trace: [302], reason: /HTTP 302/ },
  ];

  for (const { responses, trace, reason } of cases) {
    const result = decide(responses);
    assert.equal(result.outcome, 'review');
    assert.equal(result.attempts, 1);
    assert.deepEqual(result.waits, []);
    assert.deepEqual(result.statusTrace, trace);
    assert.match(result.reason, reason);
    assert.match(result.reason, /manual review/);
  }
});

test('responses beyond the four-attempt cap are ignored', () => {
  const result = decide([
    { status: 503 },
    { status: 503 },
    { status: 503 },
    { status: 503 },
    { status: 200 },
    { status: 200 },
  ]);
  assert.equal(result.outcome, 'review');
  assert.equal(result.attempts, 4);
  assert.deepEqual(result.waits, [1, 2, 4]);
  assert.deepEqual(result.statusTrace, [503, 503, 503, 503]);
});

test('mixed batches preserve independent IDs, attempts, waits, and response cursors', () => {
  const inputs = [
    { json: { id: 'mixed-success-fourth', responses: [
      { status: 503 }, { status: 503 }, { status: 503 }, { status: 200 },
    ] } },
    { json: { id: 'mixed-review-400', responses: [
      { status: 400 }, { status: 200 },
    ] } },
    { json: { id: 'mixed-success-second', responses: [
      { status: 503 }, { status: 200 }, { status: 503 },
    ] } },
  ];
  const results = executeCodeNode(decisionNode, inputs).map((item) => item.json);

  assert.deepEqual(results.map(({ id, outcome, attempts, waits, statusTrace }) => ({
    id, outcome, attempts, waits, statusTrace,
  })), [
    {
      id: 'mixed-success-fourth',
      outcome: 'success',
      attempts: 4,
      waits: [1, 2, 4],
      statusTrace: [503, 503, 503, 200],
    },
    {
      id: 'mixed-review-400',
      outcome: 'review',
      attempts: 1,
      waits: [],
      statusTrace: [400],
    },
    {
      id: 'mixed-success-second',
      outcome: 'success',
      attempts: 2,
      waits: [1],
      statusTrace: [503, 200],
    },
  ]);
});
