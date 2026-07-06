// Path: src/utils/apiDiscovery.ts
// Purpose: Zero-maintenance API auto-discovery for the built-in API Explorer.
//
// HOW IT WORKS
// Express's Router (the `router` npm package, used internally by Express 5) shares a
// single prototype object across every Router() instance in the app — including nested
// routers like `projectRouter`, `authRouter`, etc. This module patches that shared
// prototype exactly once, at import time, so that every `.get/.post/.put/.patch/.delete`
// and `.use` call anywhere in the codebase is transparently recorded — without changing
// a single route file. Because it's a structural interception (not string/regex path
// parsing), it stays accurate as routes are added, removed, or changed, with zero
// manual bookkeeping.
//
// IMPORTANT — load-order requirement:
// This module's patch must be installed before ANY route file is evaluated. This file
// itself only statically imports `express`, keeping it a lightweight leaf dependency.
// server.ts imports this module first, then dynamically `import()`s the app (which is
// what actually pulls in every route file). A dynamic import is used deliberately —
// on this codebase's dependency graph, a *static* `import` of the app module at the
// top of server.ts was empirically found to sometimes evaluate route files before this
// patch runs (an ESM/CJS-interop ordering quirk with a graph this size), even though the
// patch module is listed first. Dynamic import removes any ambiguity: it only runs when
// the line is reached, after this module has fully finished executing.
//
// Dependencies: express, zodIntrospect (auth.middleware is imported lazily — see below)

/* eslint-disable @typescript-eslint/no-explicit-any */

import { Router } from 'express';
import { safeDescribeZodObject, type FieldDescriptor } from './zodIntrospect.js';

export interface DiscoveredRoute {
  method: string;
  path: string; // full path including /api/v1 prefix
  group: string; // e.g. "projects", "auth"
  requiresAuth: boolean;
  requiresAdmin: boolean;
  bodyFields: FieldDescriptor[];
  queryFields: FieldDescriptor[];
  paramsFields: FieldDescriptor[];
}

interface RouteRecord {
  routerRef: any;
  method: string;
  path: string;
  handlers: any[];
}

interface MountRecord {
  parent: any;
  path: string;
  child: any;
}

const routeRecords: RouteRecord[] = [];
const mountRecords: MountRecord[] = [];
const bareUseHandlers = new Map<any, any[]>();

let patched = false;

function patch(): void {
  if (patched) return;
  patched = true;

  // Router() returns `router`, whose prototype is a fresh per-instance object, whose
  // OWN prototype is the real shared Router.prototype (see the `router` package source).
  // Two levels up from any instance gets us the object every router in the app shares.
  const proto: any = Object.getPrototypeOf(Object.getPrototypeOf(Router()));

  const methods = ['get', 'post', 'put', 'patch', 'delete'] as const;
  for (const method of methods) {
    const original = proto[method];
    if (typeof original !== 'function') continue;
    proto[method] = function (this: any, path: string, ...handlers: any[]) {
      if (typeof path === 'string') {
        routeRecords.push({ routerRef: this, method: method.toUpperCase(), path, handlers });
      }
      return original.call(this, path, ...handlers);
    };
  }

  const originalUse = proto.use;
  proto.use = function (this: any, ...args: any[]) {
    if (typeof args[0] === 'string') {
      const mountPath = args[0];
      for (const handler of args.slice(1)) {
        if (typeof handler === 'function' && Array.isArray(handler.stack)) {
          mountRecords.push({ parent: this, path: mountPath, child: handler });
        }
      }
    } else {
      const existing = bareUseHandlers.get(this) ?? [];
      bareUseHandlers.set(this, [...existing, ...args.filter((a) => typeof a === 'function')]);
    }
    return originalUse.apply(this, args);
  };
}

patch();

// ---------------------------------------------------------------------------
// Resolution — run lazily (on first manifest request, at request time), long
// after every route file has already been imported and registered itself
// above via the patched methods.
// ---------------------------------------------------------------------------

function resolvePrefix(routerRef: any): string {
  const segments: string[] = [];
  let current = routerRef;
  let guard = 0;

  while (guard++ < 25) {
    const rec = mountRecords.find((m) => m.child === current);
    if (!rec) break;
    segments.unshift(rec.path === '/' ? '' : rec.path);
    current = rec.parent;
  }

  return segments.join('');
}

/** Collects bare `router.use(fn)` middlewares from this router and every ancestor router. */
function collectAncestorBareUse(routerRef: any): any[] {
  const collected: any[] = [...(bareUseHandlers.get(routerRef) ?? [])];
  let current = routerRef;
  let guard = 0;

  while (guard++ < 25) {
    const rec = mountRecords.find((m) => m.child === current);
    if (!rec) break;
    collected.push(...(bareUseHandlers.get(rec.parent) ?? []));
    current = rec.parent;
  }

  return collected;
}

function deriveGroup(fullPath: string): string {
  // fullPath looks like /api/v1/projects/:id -> group "projects"
  const parts = fullPath.split('/').filter(Boolean);
  const v1Index = parts.indexOf('v1');
  const groupSegment = v1Index >= 0 ? parts[v1Index + 1] : parts[0];
  return groupSegment || 'root';
}

function findSchemas(handlers: any[]): { body?: any; query?: any; params?: any } {
  for (const handler of handlers) {
    if (handler && typeof handler === 'function' && handler.__validationSchemas) {
      return handler.__validationSchemas;
    }
  }
  return {};
}

let cachedManifest: DiscoveredRoute[] | null = null;

/**
 * Builds (and caches) the full discovered-route manifest. Imports auth.middleware.js
 * lazily/dynamically — purely to keep this module's own static import graph minimal
 * (see the load-order note at the top of this file). By the time this is called
 * (on the first request to the API Explorer), every module is long since loaded, so
 * the dynamic import resolves instantly from Node's module cache.
 */
export async function getDiscoveredRoutes(): Promise<DiscoveredRoute[]> {
  if (cachedManifest) return cachedManifest;

  const { requireAuth, requireAdmin } = await import('../middleware/auth.middleware.js');

  const manifest: DiscoveredRoute[] = routeRecords.map((rec) => {
    const prefix = resolvePrefix(rec.routerRef);
    const fullPath = `${prefix}${rec.path === '/' ? '' : rec.path}` || '/';
    const allHandlers = [...collectAncestorBareUse(rec.routerRef), ...rec.handlers];

    const schemas = findSchemas(allHandlers);

    return {
      method: rec.method,
      path: fullPath,
      group: deriveGroup(fullPath),
      requiresAuth: allHandlers.includes(requireAuth),
      requiresAdmin: allHandlers.includes(requireAdmin),
      bodyFields: schemas.body ? safeDescribeZodObject(schemas.body) : [],
      queryFields: schemas.query ? safeDescribeZodObject(schemas.query) : [],
      paramsFields: schemas.params ? safeDescribeZodObject(schemas.params) : [],
    };
  });

  // Stable, readable ordering: group alphabetically, then by path.
  manifest.sort((a, b) => a.group.localeCompare(b.group) || a.path.localeCompare(b.path));

  cachedManifest = manifest;
  return manifest;
}

/** Exposed for tests / hot-reload scenarios where the manifest needs to be rebuilt. */
export function invalidateManifestCache(): void {
  cachedManifest = null;
}
