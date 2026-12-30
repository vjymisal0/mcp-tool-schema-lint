# mcp-tool-schema-lint

[![npm version](https://img.shields.io/npm/v/mcp-tool-schema-lint.svg)](https://www.npmjs.com/package/mcp-tool-schema-lint)
[![npm downloads](https://img.shields.io/npm/dm/mcp-tool-schema-lint.svg)](https://www.npmjs.com/package/mcp-tool-schema-lint)
[![CI](https://github.com/vjymisal0/mcp-tool-schema-lint/actions/workflows/ci.yml/badge.svg)](https://github.com/vjymisal0/mcp-tool-schema-lint/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Lint your MCP server's tool definitions against the JSON Schema rules of **Claude**, **OpenAI** and **Gemini**, so a schema that one provider rejects is caught in CI instead of at runtime.

## CLI

```sh
npx mcp-tool-schema-lint tools.json
npx mcp-tool-schema-lint tools.json --providers gemini --json
```

Input can be a tools array, `{ "tools": [...] }`, or a raw JSON-RPC `tools/list` response (`-` reads stdin). Exits `1` on errors, or on warnings too with `--strict`. Exits `2` when it cannot run: an unreadable file, an unknown option or an unknown provider.

Everything runs locally. No schema is sent anywhere.

## API

```js
import { lintTools } from 'mcp-tool-schema-lint';
const issues = lintTools(tools, { providers: ['openai', 'gemini'] });
```

Each issue: `{ tool, path, rule, severity, providers, message }`. `lintTools` throws if `tools` is not an array or a provider name is unknown.

## Rules

| Rule | Providers | Checks |
|---|---|---|
| tool-name | all | OpenAI: `^[a-zA-Z0-9_-]{1,64}$`. Claude: the same characters, up to 128. Gemini: up to 128, with `.` and `:` too |
| duplicate-name | all | name is unique |
| missing-description | all | description is present |
| description-length | openai | description ≤ 1024 chars |
| missing-schema | all | `inputSchema` is present and is an object |
| invalid-keyword | all | `required`, `enum`, `anyOf`, `oneOf` and `allOf` are arrays; `properties` is an object |
| root-object | all | root schema is `type: "object"` |
| root-combinator | claude, openai | no anyOf/oneOf/allOf/enum/not at the root |
| required-unknown | all | every `required` key is defined |
| array-items | openai, gemini | arrays declare `items` |
| gemini-unsupported-keyword, type-array, enum-strings, gemini-format | gemini | keywords, type arrays and enum values that Gemini's `parameters` field does not support, and formats it may ignore |
| strict-all-required, strict-additional-properties, max-depth | openai | OpenAI strict-mode requirements: all properties required, `additionalProperties: false`, at most 10 levels |

The Gemini rules cover the `parameters` field. Gemini also has a `parametersJsonSchema` field, which takes JSON Schema and accepts keywords such as `additionalProperties`.

Rules were checked against the [Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools), [OpenAI](https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas) and [Gemini](https://aistudio.google.com/api-reference/caching) documentation on 30 December 2026. Two rules are not stated there: the 1024-character description limit for OpenAI, and `root-combinator` for Claude. Provider rules change often; issues and PRs are welcome.

## License

MIT

## Support

[Sponsor this project on GitHub](https://github.com/sponsors/vjymisal0) or [buy me a coffee](https://buymeacoffee.com/vjymisal0).
