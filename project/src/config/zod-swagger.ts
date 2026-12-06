import {
  ApiBody,
  ApiQuery,
  ApiResponse,
  type SchemaObject,
} from '@nestjs/swagger';
import { z } from 'zod';

export function openApiSchema(
  schema: z.ZodType,
  io: 'input' | 'output' = 'output',
) {
  const { $schema: _dialect, ...encoded } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io,
    unrepresentable: 'any',
  });
  return encoded as SchemaObject;
}

export const ApiZodBody = (schema: z.ZodType, required = true) =>
  ApiBody({ schema: openApiSchema(schema, 'input'), required });

export const ApiZodResponse = (status: number, schema: z.ZodType) =>
  ApiResponse({ status, schema: openApiSchema(schema) });

export function ApiZodQuery(schema: z.ZodObject) {
  const encoded = openApiSchema(schema, 'input');
  return (
    target: object,
    propertyKey: string | symbol,
    descriptor: PropertyDescriptor,
  ) => {
    for (const [name, property] of Object.entries(encoded.properties ?? {}))
      ApiQuery({
        name,
        required: encoded.required?.includes(name) === true,
        schema: property,
      })(target, propertyKey, descriptor);
  };
}
