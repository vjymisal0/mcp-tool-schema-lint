# Changelog

## 0.3.0

This version finds problems that 0.2.4 missed, so a check that passed before can now fail.

- Name length now follows each provider. Claude and Gemini accept 128 characters, and Gemini also accepts dots and colons. OpenAI Chat Completions still allows 64.
- The OpenAI nesting limit is 10 levels, not 5, as in OpenAI's structured outputs guide.
- Gemini: more JSON Schema keywords that its `parameters` field does not support are reported, such as `exclusiveMinimum`, `multipleOf`, `uniqueItems` and `prefixItems`. The list comes from the Gemini API reference.
- `required` keys are checked when `properties` is missing, and names such as `constructor` no longer pass by accident.
- Types such as `["array", "null"]`, objects without a `type` or `properties`, and schemas inside `additionalProperties`, `patternProperties`, `prefixItems` and item lists get the same checks as other schemas.
- A tool name that is not a string is an error.
- Malformed input is reported instead of crashing. The new `invalid-keyword` rule covers values such as `"required": true`.
- Cyclic, very deep and very wide schemas no longer crash.
- An unknown provider is an error. Before, `--providers gemni` checked nothing and passed.
- The command refuses unknown options, a missing `--providers` value and more than one file, with exit code 2. Before, it ignored them.
- The command reads files that start with a byte order mark, as PowerShell writes them.
- The README lists every rule, and says that the Gemini rules cover the `parameters` field.

## 0.2.4

- LICENSE names Vijay Misal as the copyright holder.
- CI tests Node 18, 20, 22 and 24.

## 0.2.3

- Set the npm `author` field to Vijay Misal (https://github.com/vjymisal0).

## 0.2.0

- Added TypeScript declarations for `lintTools`, `extractTools` and the `Issue` shape.
- Exposed `./package.json` in the exports map.

## 0.1.0

- Initial release.
