// Path: src/routes/v1/apiExplorer.routes.ts
// Purpose: Admin-only meta routes powering the built-in API Explorer
// Dependencies: express, apiExplorer.controller, auth.middleware

import { Router } from 'express';
import { requireAuth, requireAdmin } from '../../middleware/auth.middleware.js';
import { getRouteManifest, getOpenApiSpec } from '../../controllers/apiExplorer.controller.js';

const router: Router = Router();

// Admin-only: exposes every registered endpoint in the API, including auth
// requirements and request schemas. Must never be public.
router.get('/routes', requireAuth, requireAdmin, getRouteManifest);
router.get('/openapi.json', requireAuth, requireAdmin, getOpenApiSpec);

export default router;
