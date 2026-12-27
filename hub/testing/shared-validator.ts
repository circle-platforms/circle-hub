// The schemas of the Hub's tools are compiled once for all MCP clients of a test process. The client of the SDK compiles the output schema of every tool each time it lists them, 0.2 to 0.4 seconds, and a story
// connects anew for every member and every step. A schema is compiled again as soon as one character of it differs.
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import type { JsonSchemaType, jsonSchemaValidator, JsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/types.js';

const compiled = new Map<string, JsonSchemaValidator<unknown>>();
/** For the options of `new Client(…)`. */
export const sharedValidator: { jsonSchemaValidator: jsonSchemaValidator } = {
  jsonSchemaValidator: {
    getValidator<T>(schema: JsonSchemaType): JsonSchemaValidator<T> {
      const text = JSON.stringify(schema);
      let validator = compiled.get(text);
      // An instance for each: two schemas may carry one $id, and the instance answers for an $id it knows with the first.
      if (validator === undefined) compiled.set(text, validator = new AjvJsonSchemaValidator().getValidator<unknown>(JSON.parse(text) as JsonSchemaType));
      return validator as JsonSchemaValidator<T>;
    },
  },
};
