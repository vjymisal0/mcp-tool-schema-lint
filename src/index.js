const ALL = ['claude', 'openai', 'gemini'];
// Strictest first, so the pattern shown is one that every failing provider accepts.
// OpenAI: the Chat Completions reference, "maximum length of 64". Claude: the "Define tools" guide.
// Gemini: FunctionDeclaration.name in the API reference.
const NAME_RE = { openai: /^[a-zA-Z0-9_-]{1,64}$/, claude: /^[a-zA-Z0-9_-]{1,128}$/, gemini: /^[a-zA-Z0-9_:.-]{1,128}$/ };
// JSON Schema keywords that are not fields of Gemini's Schema object, which rejects unknown fields:
// https://aistudio.google.com/api-reference/caching
const GEMINI_UNSUPPORTED = [
  '$ref', '$defs', 'definitions', 'oneOf', 'allOf', 'not', 'patternProperties', 'additionalProperties', 'const', 'if', 'then', 'else', '$schema',
  '$id', '$anchor', '$comment', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'uniqueItems', 'prefixItems', 'additionalItems',
  'contains', 'minContains', 'maxContains', 'propertyNames', 'dependentRequired', 'dependentSchemas', 'unevaluatedProperties', 'unevaluatedItems',
  'examples', 'readOnly', 'writeOnly', 'deprecated', 'contentEncoding', 'contentMediaType',
];
// https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas
const OPENAI_MAX_DEPTH = 10;
const COMBINATORS = ['anyOf', 'oneOf', 'allOf'];

/** @typedef {{ tool: string, path: string, rule: string, severity: 'error'|'warning', providers: string[], message: string }} Issue */

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const obj = (x) => (isObject(x) ? x : {});
const list = (x) => (Array.isArray(x) ? x : []);
const hasType = (node, type) => node.type === type || list(node.type).includes(type);

/** `level` counts nesting through properties and items only; `branch` marks a direct anyOf, oneOf or allOf entry. */
function children({ node, path, level }) {
  const kids = [];
  const map = (key, level) => { for (const [k, v] of Object.entries(obj(node[key]))) kids.push({ node: v, path: `${path}.${key}.${k}`, level }); };
  const array = (key, branch) => list(node[key]).forEach((v, i) => kids.push({ node: v, path: `${path}.${key}[${i}]`, branch }));
  map('properties', level + 1);
  kids.push({ node: node.items, path: `${path}.items`, level: level + 1 });
  for (const key of COMBINATORS) array(key, true);
  for (const key of ['$defs', 'definitions', 'patternProperties']) map(key);
  kids.push({ node: node.additionalProperties, path: `${path}.additionalProperties` });
  for (const key of ['prefixItems', 'items']) array(key);
  return kids.filter((k) => isObject(k.node));
}

/** Every schema node, parents first. Keeps its own stack, so deep and cyclic schemas are safe. */
function schemaNodes(root) {
  const nodes = [];
  const open = new Set();
  const stack = [{ node: root, path: 'inputSchema', level: 1 }];
  while (stack.length) {
    const item = stack.pop();
    if (item.close) { open.delete(item.close); continue; }
    if (open.has(item.node)) continue;
    nodes.push(item);
    open.add(item.node);
    stack.push({ close: item.node });
    const kids = children(item);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return nodes;
}

/**
 * Lint an array of MCP tool definitions ({ name, description, inputSchema }).
 * @param {Array<object>} tools
 * @param {{ providers?: string[] }} [opts]
 * @returns {Issue[]}
 */
export function lintTools(tools, { providers = ALL } = {}) {
  if (!Array.isArray(tools)) throw new TypeError('Expected an array of tools. Use extractTools() for a tools/list response.');
  if (typeof providers === 'string') providers = providers.split(',');
  for (const p of providers) if (!ALL.includes(p)) throw new RangeError(`Unknown provider "${p}". Use claude, openai or gemini.`);
  const issues = [];
  const add = (tool, path, rule, severity, provs, message) => {
    const ps = provs.filter((p) => providers.includes(p));
    if (ps.length) issues.push({ tool, path, rule, severity, providers: ps, message });
  };
  const seen = new Set();

  for (const t of tools) {
    const name = typeof t?.name === 'string' ? t.name : '<unnamed>';
    const badFor = Object.keys(NAME_RE).filter((p) => providers.includes(p) && !NAME_RE[p].test(name));
    if (badFor.length) add(name, 'name', 'tool-name', 'error', ALL.filter((p) => badFor.includes(p)), `Tool name must match ${NAME_RE[badFor[0]].source}.`);
    if (seen.has(name)) add(name, 'name', 'duplicate-name', 'error', ALL, 'Duplicate tool name.');
    seen.add(name);

    if (typeof t?.description !== 'string' || !t.description.trim()) add(name, 'description', 'missing-description', 'warning', ALL, 'Missing description; models pick tools largely from it.');
    else if (t.description.length > 1024) add(name, 'description', 'description-length', 'error', ['openai'], `Description is ${t.description.length} chars; OpenAI limits it to 1024.`);

    const s = t?.inputSchema;
    if (!s) { add(name, 'inputSchema', 'missing-schema', 'error', ALL, 'Missing inputSchema.'); continue; }
    if (typeof s !== 'object') { add(name, 'inputSchema', 'missing-schema', 'error', ALL, 'inputSchema must be a JSON Schema object.'); continue; }
    if (s.type !== 'object') add(name, 'inputSchema.type', 'root-object', 'error', ALL, 'Root inputSchema must have type "object".');
    for (const k of ['anyOf', 'oneOf', 'allOf', 'enum', 'not'])
      if (k in s) add(name, `inputSchema.${k}`, 'root-combinator', 'error', ['openai', 'claude'], `"${k}" is not allowed at the root of a tool schema.`);
    const nodes = schemaNodes(s);
    const d = nodes.reduce((max, n) => Math.max(max, n.level || 0), 0);
    if (d > OPENAI_MAX_DEPTH) add(name, 'inputSchema', 'max-depth', 'warning', ['openai'], `Schema nests ${d} levels; OpenAI strict mode allows ${OPENAI_MAX_DEPTH}.`);

    for (const { node, path, branch } of nodes) {
      for (const k of ['required', 'enum', ...COMBINATORS])
        if (node[k] !== undefined && !Array.isArray(node[k])) add(name, `${path}.${k}`, 'invalid-keyword', 'error', ALL, `"${k}" must be an array.`);
      if (node.properties !== undefined && !isObject(node.properties)) add(name, `${path}.properties`, 'invalid-keyword', 'error', ALL, '"properties" must be an object.');
      for (const k of GEMINI_UNSUPPORTED)
        if (k in node) add(name, `${path}.${k}`, 'gemini-unsupported-keyword', 'error', ['gemini'], `Gemini's "parameters" field does not support "${k}".`);
      if (Array.isArray(node.type)) add(name, `${path}.type`, 'type-array', 'warning', ['gemini'], 'Gemini does not accept type arrays; use "nullable": true.');
      if (hasType(node, 'object') || (node.type === undefined && node.properties)) {
        const props = obj(node.properties);
        const req = new Set(list(node.required));
        // Without properties here, the keys may be defined beside this node or by another keyword.
        const elsewhere = !node.properties && (branch || isObject(node.additionalProperties) || ['$ref', 'patternProperties', ...COMBINATORS].some((k) => k in node));
        if (!elsewhere) for (const r of req) if (!Object.hasOwn(props, r)) add(name, `${path}.required`, 'required-unknown', 'error', ALL, `"${r}" is required but not defined in properties.`);
        const optional = Object.keys(props).filter((p) => !req.has(p));
        if (optional.length) add(name, `${path}.required`, 'strict-all-required', 'warning', ['openai'], `OpenAI strict mode requires every property in "required" (optional: ${optional.join(', ')}).`);
        if (node.additionalProperties !== false) add(name, path, 'strict-additional-properties', 'warning', ['openai'], 'OpenAI strict mode requires "additionalProperties": false.');
      }
      if (hasType(node, 'array') && !node.items) add(name, path, 'array-items', 'error', ['openai', 'gemini'], 'Array schema is missing "items".');
      if (list(node.enum).some((v) => typeof v !== 'string')) add(name, `${path}.enum`, 'enum-strings', 'warning', ['gemini'], 'Gemini only supports string enums.');
      if (node.format && !['date-time', 'enum'].includes(node.format)) add(name, `${path}.format`, 'gemini-format', 'warning', ['gemini'], `Gemini accepts format "${node.format}" but may ignore it.`);
    }
  }
  return issues;
}

/** Extract tools from a tools/list response, `{ tools: [...] }`, or a bare array. */
export function extractTools(json) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.tools)) return json.tools;
  if (Array.isArray(json?.result?.tools)) return json.result.tools;
  throw new Error('Expected an array of tools, { tools: [...] }, or a JSON-RPC tools/list response.');
}
