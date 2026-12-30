import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { lintTools, extractTools } from '../src/index.js';

const good = { name: 'get_weather', description: 'Get weather', inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'], additionalProperties: false } };

test('clean tool has no issues for claude/openai', () => assert.deepEqual(lintTools([good], { providers: ['claude', 'openai'] }), []));
test('bad name', () => assert.ok(lintTools([{ ...good, name: 'get weather!' }]).some((i) => i.rule === 'tool-name')));
test('gemini $ref only flagged for gemini', () => {
  const t = { ...good, inputSchema: { ...good.inputSchema, properties: { city: { $ref: '#/$defs/c' } } } };
  assert.ok(lintTools([t], { providers: ['gemini'] }).some((i) => i.rule === 'gemini-unsupported-keyword'));
  assert.deepEqual(lintTools([t], { providers: ['claude'] }), []);
});
test('required unknown', () => assert.ok(lintTools([{ ...good, inputSchema: { ...good.inputSchema, required: ['x', 'city'] } }]).some((i) => i.rule === 'required-unknown')));
test('root combinator', () => assert.ok(lintTools([{ ...good, inputSchema: { type: 'object', anyOf: [] } }]).some((i) => i.rule === 'root-combinator')));
test('extract from tools/list', () => assert.equal(extractTools({ result: { tools: [good] } }).length, 1));

const rules = (tool, providers) => lintTools([tool], providers && { providers }).map((i) => i.rule);
const withSchema = (inputSchema) => ({ ...good, inputSchema });
const withProp = (q) => withSchema({ type: 'object', properties: { q }, required: ['q'], additionalProperties: false });

test('name limits follow each provider', () => {
  const failing = (name) => lintTools([{ ...good, name }]).filter((i) => i.rule === 'tool-name').flatMap((i) => i.providers);
  assert.deepEqual(failing('a'.repeat(64)), []);
  assert.deepEqual(failing('a'.repeat(65)), ['openai']);
  assert.deepEqual(failing('a'.repeat(128)), ['openai']);
  assert.deepEqual(failing('a'.repeat(129)), ['claude', 'openai', 'gemini']);
  assert.deepEqual(failing('files.read'), ['claude', 'openai']);
  assert.deepEqual(failing('get weather!'), ['claude', 'openai', 'gemini']);
});
test('a name that is not a string is an error', () => assert.ok(rules({ ...good, name: 123 }).includes('tool-name')));

test('OpenAI strict mode allows 10 levels', () => {
  const nest = (levels) => (levels === 1 ? { type: 'string' } : { type: 'object', properties: { a: nest(levels - 1) }, required: ['a'], additionalProperties: false });
  assert.ok(!rules(withSchema(nest(10)), ['openai']).includes('max-depth'));
  assert.ok(rules(withSchema(nest(11)), ['openai']).includes('max-depth'));
});

test('JSON Schema keywords missing from the Gemini Schema object are flagged', () => {
  for (const [k, v] of Object.entries({ exclusiveMinimum: 0, exclusiveMaximum: 9, multipleOf: 2, uniqueItems: true, prefixItems: [], examples: [1], $id: 'x', $comment: 'x', propertyNames: {}, dependentRequired: {} }))
    assert.deepEqual(rules(withProp({ type: 'number', [k]: v }), ['gemini']).filter((r) => r === 'gemini-unsupported-keyword').length, 2, k); // the root additionalProperties is the other one
});

test('required keys are checked without properties and against own keys only', () => {
  assert.ok(rules(withSchema({ type: 'object', required: ['q'] }), ['claude']).includes('required-unknown'));
  assert.ok(rules(withSchema({ type: 'object', properties: { q: {} }, required: ['constructor'] }), ['claude']).includes('required-unknown'));
  // The key can be defined next to the branch, or allowed by a map.
  assert.deepEqual(rules(withProp({ type: 'object', properties: { a: {} }, anyOf: [{ type: 'object', required: ['a'] }] }), ['claude']), []);
  assert.deepEqual(rules(withProp({ type: 'object', additionalProperties: { type: 'string' }, required: ['a'] }), ['claude']), []);
});

test('nullable and untyped nodes get the same checks', () => {
  assert.ok(rules(withProp({ type: ['array', 'null'] }), ['openai']).includes('array-items'));
  assert.ok(rules(withProp({ type: ['object', 'null'], properties: { a: {} } }), ['openai']).includes('strict-all-required'));
  assert.ok(rules(withProp({ properties: { a: {} } }), ['openai']).includes('strict-additional-properties'));
  assert.ok(rules(withSchema({ type: 'object' }), ['openai']).includes('strict-additional-properties'));
});

test('schemas inside maps and tuples are checked', () => {
  const bad = { type: 'array' };
  for (const node of [{ type: 'object', additionalProperties: bad }, { type: 'object', patternProperties: { '^a': bad } }, { type: 'array', prefixItems: [bad], items: {} }, { type: 'array', items: [bad] }])
    assert.ok(rules(withProp(node), ['openai']).includes('array-items'), JSON.stringify(node));
});

test('malformed keywords are reported instead of crashing', () => {
  for (const [k, v] of Object.entries({ required: true, enum: 'a', anyOf: {}, oneOf: 1, allOf: 'x', properties: 'x' })) {
    const issues = lintTools([withProp({ type: 'object', [k]: v })], { providers: ['claude'] });
    assert.deepEqual(issues.map((i) => [i.rule, i.path]), [['invalid-keyword', `inputSchema.properties.q.${k}`]], k);
  }
  assert.ok(rules({ ...good, description: 5 }).includes('missing-description'));
  for (const s of ['object', true, 5]) assert.deepEqual(rules({ ...good, inputSchema: s }), ['missing-schema']);
  assert.ok(rules(null).includes('missing-schema'));
});

test('cyclic, deep and wide schemas finish', () => {
  const cyclic = { type: 'object', properties: {}, required: ['self'], additionalProperties: false };
  cyclic.properties.self = cyclic;
  assert.deepEqual(rules(withSchema(cyclic), ['claude', 'openai']), []);
  let deep = { type: 'string' };
  for (let i = 0; i < 20000; i++) deep = { type: 'array', items: deep };
  assert.ok(rules(withProp(deep), ['openai']).includes('max-depth'));
  const properties = Object.fromEntries(Array.from({ length: 200000 }, (_, i) => [`p${i}`, {}]));
  assert.deepEqual(rules(withSchema({ type: 'object', properties }), ['claude']), []);
});

test('unknown providers and non-array input throw', () => {
  assert.throws(() => lintTools([good], { providers: ['gemni'] }), /Unknown provider "gemni"/);
  assert.throws(() => lintTools({ tools: [good] }), /array of tools/);
});

const run = (args, input) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/cli.js', import.meta.url)), ...args], { input, encoding: 'utf8', maxBuffer: 1e9 });
test('CLI refuses what it would otherwise skip', () => {
  const tools = JSON.stringify([good]);
  for (const [args, message] of [
    [['-', '--providers', 'gemni'], /Unknown provider "gemni"/],
    [['-', '--providers'], /--providers needs a value/],
    [['-', '--providers', '--json'], /--providers needs a value/],
    [['-', '--providers=gemini'], /Unknown option --providers=gemini/],
    [['-', '--stirct'], /Unknown option --stirct/],
    [['a.json', 'b.json'], /one file/],
    [['--json'], /one file/],
  ]) {
    const r = run(args, tools);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, message);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
});
test('CLI reads a file with a byte order mark and options in any order', () => {
  const r = run(['--providers', 'claude, openai', '-'], `\uFEFF${JSON.stringify([good])}`);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, '\n1 tools, 0 errors, 0 warnings\n');
});
test('CLI exit codes', () => {
  const warn = JSON.stringify([{ ...good, description: '' }]);
  assert.equal(run(['-', '--providers', 'claude'], warn).status, 0);
  assert.equal(run(['-', '--providers', 'claude', '--strict'], warn).status, 1);
  assert.equal(run(['-'], JSON.stringify([{ ...good, name: 'a b' }])).status, 1);
  assert.equal(run(['-'], '{').status, 2);
});
