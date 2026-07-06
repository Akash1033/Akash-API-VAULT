// Path: src/api/apiExplorer.ts
// Purpose: API calls for the built-in API Explorer (route manifest + OpenAPI export)
// Dependencies: axios instance

import { api as axiosInstance } from './axios';

export interface FieldDescriptor {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'enum' | 'date' | 'unknown';
  required: boolean;
  nullable: boolean;
  defaultValue?: unknown;
  enumValues?: string[];
  itemType?: FieldDescriptor['type'];
  children?: FieldDescriptor[];
  constraints?: {
    min?: number;
    max?: number;
    format?: string;
  };
}

export interface DiscoveredRoute {
  method: string;
  path: string;
  group: string;
  requiresAuth: boolean;
  requiresAdmin: boolean;
  bodyFields: FieldDescriptor[];
  queryFields: FieldDescriptor[];
  paramsFields: FieldDescriptor[];
}

export interface RouteGroup {
  group: string;
  routes: DiscoveredRoute[];
}

export const getApiManifest = () =>
  axiosInstance
    .get<{ data: { groups: RouteGroup[]; totalRoutes: number } }>('/_meta/routes')
    .then((r) => r.data.data);

export const getOpenApiSpecUrl = () => {
  const base = axiosInstance.defaults.baseURL ?? '';
  return `${base}/_meta/openapi.json`;
};
