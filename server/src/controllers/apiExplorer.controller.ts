// Path: src/controllers/apiExplorer.controller.ts
// Purpose: Serves the auto-discovered API route manifest (for the in-app API Explorer)
//          and a generated OpenAPI 3.0 document (for exporting to Postman/Insomnia/etc.)
// Dependencies: apiDiscovery, ApiResponse, catchAsync

import type { Request, Response } from 'express';
import { getDiscoveredRoutes, type DiscoveredRoute } from '../utils/apiDiscovery.js';
import type { FieldDescriptor } from '../utils/zodIntrospect.js';
import { catchAsync } from '../utils/catchAsync.js';
import { ApiResponse } from '../utils/ApiResponse.js';

export const getRouteManifest = catchAsync(async (_req: Request, res: Response) => {
  const routes = await getDiscoveredRoutes();

  const groups = new Map<string, DiscoveredRoute[]>();
  for (const route of routes) {
    const list = groups.get(route.group) ?? [];
    list.push(route);
    groups.set(route.group, list);
  }

  const payload = Array.from(groups.entries()).map(([group, groupRoutes]) => ({
    group,
    routes: groupRoutes,
  }));

  ApiResponse.ok(res, { groups: payload, totalRoutes: routes.length }, 'API route manifest');
});

// ---------------------------------------------------------------------------
// OpenAPI 3.0 export — a bonus on top of the discovery engine. Since the same
// manifest already carries method/path/auth/schema info, this is essentially
// free: it lets the discovered API be imported into Postman, Insomnia, or a
// standalone Swagger UI instance if ever wanted, without maintaining a second
// source of truth.
// ---------------------------------------------------------------------------

function fieldsToJsonSchema(fields: FieldDescriptor[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const field of fields) {
    if (field.required) required.push(field.name);

    let schema: Record<string, unknown>;
    switch (field.type) {
      case 'array':
        schema = { type: 'array', items: { type: field.itemType ?? 'string' } };
        break;
      case 'object':
        schema = field.children ? fieldsToJsonSchema(field.children) : { type: 'object' };
        break;
      case 'enum':
        schema = { type: 'string', enum: field.enumValues ?? [] };
        break;
      case 'date':
        schema = { type: 'string', format: 'date-time' };
        break;
      default:
        schema = { type: field.type === 'unknown' ? 'string' : field.type };
    }

    if (field.constraints?.min !== undefined) schema.minimum = field.constraints.min;
    if (field.constraints?.max !== undefined) schema.maximum = field.constraints.max;
    if (field.constraints?.format) schema.format = field.constraints.format;
    if (field.defaultValue !== undefined) schema.default = field.defaultValue;

    properties[field.name] = schema;
  }

  return { type: 'object', properties, required };
}

export const getOpenApiSpec = catchAsync(async (req: Request, res: Response) => {
  const routes = await getDiscoveredRoutes();

  const paths: Record<string, Record<string, unknown>> = {};

  for (const route of routes) {
    // Convert Express :param syntax to OpenAPI {param} syntax
    const openApiPath = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    paths[openApiPath] ??= {};

    const parameters = [
      ...route.paramsFields.map((f) => ({
        name: f.name,
        in: 'path',
        required: true,
        schema: { type: f.type === 'unknown' ? 'string' : f.type },
      })),
      ...route.queryFields.map((f) => ({
        name: f.name,
        in: 'query',
        required: f.required,
        schema: { type: f.type === 'unknown' ? 'string' : f.type },
      })),
      // Any :param not explicitly validated still needs to appear so the path resolves
      ...Array.from(route.path.matchAll(/:([A-Za-z0-9_]+)/g))
        .map((m) => m[1])
        .filter((name) => !route.paramsFields.some((f) => f.name === name))
        .map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
    ];

    paths[openApiPath][route.method.toLowerCase()] = {
      tags: [route.group],
      summary: `${route.method} ${openApiPath}`,
      security: route.requiresAuth ? [{ bearerAuth: [] }] : [],
      parameters,
      ...(route.bodyFields.length
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: fieldsToJsonSchema(route.bodyFields) } },
            },
          }
        : {}),
      responses: {
        '200': { description: 'Success' },
        '400': { description: 'Validation error' },
        ...(route.requiresAuth ? { '401': { description: 'Unauthorized' } } : {}),
      },
    };
  }

  const spec = {
    openapi: '3.0.3',
    info: {
      title: 'Portfolio Platform API',
      version: '1.0.0',
      description: 'Auto-generated from the live route registry — always in sync with the codebase.',
    },
    servers: [{ url: `${req.protocol}://${req.get('host')}` }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
    },
    paths,
  };

  res.status(200).json(spec);
});
