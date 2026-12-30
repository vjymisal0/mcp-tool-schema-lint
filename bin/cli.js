#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { lintTools, extractTools } from '../src/index.js';

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) {
  console.log(`Usage: mcp-tool-schema-lint <tools.json | -> [--providers claude,openai,gemini] [--json] [--strict]

  <file>       JSON file: tools array, { tools }, or a tools/list response ("-" reads stdin)
  --providers  Comma-separated providers to check (default: all)
  --json       Print issues as JSON
  --strict     Exit non-zero on warnings too`);
  process.exit(args.length ? 0 : 2);
}

const files = [];
let providers;
let problem;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--providers') {
    const value = args[++i];
    if (!value || value.startsWith('-')) problem ??= '--providers needs a value, such as claude,openai';
    else providers = value.split(',').map((s) => s.trim().toLowerCase());
  } else if (a === '-' || !a.startsWith('-')) files.push(a);
  else if (a !== '--json' && a !== '--strict') problem ??= `Unknown option ${a}`;
}
if (files.length !== 1) problem ??= 'Give one file, or - to read stdin';

let tools;
let issues;
try {
  if (problem) throw new Error(problem);
  // PowerShell writes a byte order mark, which JSON.parse refuses.
  tools = extractTools(JSON.parse(readFileSync(files[0] === '-' ? 0 : files[0], 'utf8').replace(/^\uFEFF/, '')));
  issues = lintTools(tools, providers ? { providers } : undefined);
} catch (e) { console.error(`error: ${e.message}`); process.exit(2); }

if (args.includes('--json')) console.log(JSON.stringify(issues, null, 2));
else {
  for (const i of issues) console.log(`${i.severity === 'error' ? '✖' : '⚠'} ${i.tool}  ${i.path}  ${i.message}  [${i.rule}; ${i.providers.join(', ')}]`);
  const errs = issues.filter((i) => i.severity === 'error').length;
  console.log(`\n${tools.length} tools, ${errs} errors, ${issues.length - errs} warnings`);
}
// Set the code instead of exiting, so long output to a pipe is written in full.
process.exitCode = issues.some((i) => i.severity === 'error') || (args.includes('--strict') && issues.length) ? 1 : 0;
