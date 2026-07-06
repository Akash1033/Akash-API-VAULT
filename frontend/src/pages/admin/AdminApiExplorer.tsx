// Path: src/pages/admin/AdminApiExplorer.tsx
// Purpose: Built-in API Explorer — Postman/Swagger-style request builder for every
//          auto-discovered endpoint in the backend. No manual endpoint list to
//          maintain: the sidebar is populated straight from GET /_meta/routes,
//          which reflects the live Express route registry.
// Dependencies: react, @tanstack/react-query, axios instance, apiExplorer api

import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api as axiosInstance } from '../../api/axios';
import { getApiManifest, getOpenApiSpecUrl, type DiscoveredRoute, type FieldDescriptor } from '../../api/apiExplorer';
import { useAuthStore } from '../../store/authStore';
import { useToast } from '../../store/uiStore';

const METHOD_COLORS: Record<string, { bg: string; text: string }> = {
  GET: { bg: 'rgba(74,222,128,0.12)', text: 'text-green' },
  POST: { bg: 'rgba(96,165,250,0.12)', text: 'text-blue' },
  PUT: { bg: 'rgba(251,191,36,0.12)', text: 'text-amber' },
  PATCH: { bg: 'rgba(251,191,36,0.12)', text: 'text-amber' },
  DELETE: { bg: 'rgba(248,113,113,0.12)', text: 'text-red' },
};

function MethodBadge({ method }: { method: string }) {
  const c = METHOD_COLORS[method] ?? { bg: 'rgba(255,255,255,0.1)', text: 'text-textSecondary' };
  return (
    <span
      className={`font-mono text-[10px] px-[8px] py-[2px] rounded-[12px] ${c.text} shrink-0`}
      style={{ background: c.bg }}
    >
      {method}
    </span>
  );
}

function sampleValue(field: FieldDescriptor): unknown {
  if (field.defaultValue !== undefined) return field.defaultValue;
  switch (field.type) {
    case 'string':
      if (field.constraints?.format === 'email') return 'user@example.com';
      if (field.constraints?.format === 'url') return 'https://example.com';
      return '';
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'date':
      return new Date().toISOString();
    case 'enum':
      return field.enumValues?.[0] ?? '';
    case 'array':
      return [];
    case 'object':
      return field.children
        ? Object.fromEntries(field.children.map((c) => [c.name, sampleValue(c)]))
        : {};
    default:
      return null;
  }
}

function buildSampleBody(fields: FieldDescriptor[]): Record<string, unknown> {
  return Object.fromEntries(fields.map((f) => [f.name, sampleValue(f)]));
}

function extractPathParamNames(path: string): string[] {
  return Array.from(path.matchAll(/:([A-Za-z0-9_]+)/g)).map((m) => m[1]);
}

interface ResponseState {
  status: number | null;
  ok: boolean;
  timeMs: number;
  body: unknown;
  error?: string;
}

export const AdminApiExplorer: React.FC = () => {
  const { showToast } = useToast();
  const accessToken = useAuthStore((s) => s.accessToken);

  const { data: manifest, isLoading, isError } = useQuery({
    queryKey: ['api-explorer-manifest'],
    queryFn: getApiManifest,
  });

  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<DiscoveredRoute | null>(null);
  const [pathParams, setPathParams] = useState<Record<string, string>>({});
  const [queryParams, setQueryParams] = useState<Record<string, string>>({});
  const [bodyJson, setBodyJson] = useState('');
  const [sending, setSending] = useState(false);
  const [response, setResponse] = useState<ResponseState | null>(null);

  const filteredGroups = useMemo(() => {
    if (!manifest) return [];
    if (!search.trim()) return manifest.groups;
    const q = search.toLowerCase();
    return manifest.groups
      .map((g) => ({ ...g, routes: g.routes.filter((r) => r.path.toLowerCase().includes(q) || r.method.toLowerCase().includes(q)) }))
      .filter((g) => g.routes.length > 0);
  }, [manifest, search]);

  function selectRoute(route: DiscoveredRoute) {
    setSelected(route);
    setPathParams(Object.fromEntries(extractPathParamNames(route.path).map((n) => [n, ''])));
    setQueryParams(Object.fromEntries(route.queryFields.map((f) => [f.name, ''])));
    setBodyJson(route.bodyFields.length ? JSON.stringify(buildSampleBody(route.bodyFields), null, 2) : '');
    setResponse(null);
  }

  async function sendRequest() {
    if (!selected) return;
    setSending(true);
    setResponse(null);

    const relativePath = selected.path.replace(/^\/api\/v1/, '') || '/';
    const resolvedPath = relativePath.replace(/:([A-Za-z0-9_]+)/g, (_m, name) => encodeURIComponent(pathParams[name] ?? ''));

    const params = Object.fromEntries(Object.entries(queryParams).filter(([, v]) => v !== ''));

    let data: unknown = undefined;
    if (['POST', 'PUT', 'PATCH'].includes(selected.method) && bodyJson.trim()) {
      try {
        data = JSON.parse(bodyJson);
      } catch {
        setResponse({ status: null, ok: false, timeMs: 0, body: null, error: 'Body is not valid JSON' });
        setSending(false);
        return;
      }
    }

    const start = performance.now();
    try {
      const res = await axiosInstance.request({
        method: selected.method.toLowerCase(),
        url: resolvedPath,
        params,
        data,
      });
      setResponse({ status: res.status, ok: true, timeMs: Math.round(performance.now() - start), body: res.data });
    } catch (err: unknown) {
      const axiosErr = err as { response?: { status: number; data: unknown }; message?: string };
      if (axiosErr.response) {
        setResponse({
          status: axiosErr.response.status,
          ok: false,
          timeMs: Math.round(performance.now() - start),
          body: axiosErr.response.data,
        });
      } else {
        setResponse({ status: null, ok: false, timeMs: Math.round(performance.now() - start), body: null, error: axiosErr.message ?? 'Request failed' });
      }
    } finally {
      setSending(false);
    }
  }

  function copyAsCurl() {
    if (!selected) return;
    const base = axiosInstance.defaults.baseURL ?? '';
    const relativePath = selected.path.replace(/^\/api\/v1/, '') || '/';
    const resolvedPath = relativePath.replace(/:([A-Za-z0-9_]+)/g, (_m, name) => encodeURIComponent(pathParams[name] ?? `:${name}`));
    const url = new URL(base + resolvedPath);
    Object.entries(queryParams).forEach(([k, v]) => { if (v) url.searchParams.set(k, v); });

    let curl = `curl -X ${selected.method} '${url.toString()}'`;
    if (selected.requiresAuth && accessToken) curl += ` \\\n  -H 'Authorization: Bearer ${accessToken}'`;
    if (['POST', 'PUT', 'PATCH'].includes(selected.method) && bodyJson.trim()) {
      curl += ` \\\n  -H 'Content-Type: application/json' \\\n  -d '${bodyJson.replace(/'/g, "'\\''")}'`;
    }

    navigator.clipboard.writeText(curl);
    showToast('cURL command copied to clipboard', 'success');
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-[20px]">
        <div>
          <h1 className="font-mono text-[18px] text-textPrimary mb-[4px]">API Explorer</h1>
          <p className="font-mono text-[11px] text-textMuted">
            {manifest ? `${manifest.totalRoutes} endpoints discovered from the live route registry` : 'Discovering endpoints…'}
          </p>
        </div>
        <a
          href={getOpenApiSpecUrl()}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-[11px] text-textMuted hover:text-green border border-border rounded-[6px] px-[12px] py-[6px] no-underline transition-colors"
        >
          ↓ openapi.json
        </a>
      </div>

      {isError && (
        <div className="font-mono text-[12px] text-red border border-red/30 rounded-[6px] p-[16px]">
          Failed to load the route manifest. Are you logged in as an admin?
        </div>
      )}

      {!isError && (
        <div className="flex-1 grid grid-cols-[260px_1fr] gap-[16px] min-h-0">
          {/* SIDEBAR */}
          <div className="bg-bgSurface border border-border rounded-[8px] overflow-hidden flex flex-col">
            <div className="p-[10px] border-b border-border">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="filter endpoints…"
                className="w-full bg-bgRaised border border-border rounded-[4px] px-[10px] py-[6px] font-mono text-[11px] text-textPrimary placeholder:text-textMuted outline-none focus:border-green"
              />
            </div>
            <div className="flex-1 overflow-y-auto py-[8px]">
              {isLoading && <div className="font-mono text-[11px] text-textMuted px-[16px] py-[8px]">loading…</div>}
              {filteredGroups.map((g) => (
                <div key={g.group} className="mb-[6px]">
                  <div className="font-mono text-[10px] text-textMuted px-[16px] py-[6px] uppercase tracking-wide">
                    // {g.group}
                  </div>
                  {g.routes.map((r) => {
                    const isActive = selected?.method === r.method && selected?.path === r.path;
                    return (
                      <div
                        key={`${r.method}-${r.path}`}
                        onClick={() => selectRoute(r)}
                        className={`px-[16px] py-[7px] flex items-center gap-[8px] cursor-pointer transition-colors border-l-[2px] ${
                          isActive ? 'bg-bgRaised border-amber' : 'border-transparent hover:bg-bgRaised'
                        }`}
                      >
                        <MethodBadge method={r.method} />
                        <span className={`font-mono text-[11px] truncate ${isActive ? 'text-amber' : 'text-textSecondary'}`}>
                          {r.path.replace(/^\/api\/v1/, '')}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* MAIN PANEL */}
          <div className="flex flex-col gap-[16px] min-h-0 overflow-y-auto">
            {!selected && (
              <div className="flex-1 flex items-center justify-center border border-dashed border-border rounded-[8px]">
                <p className="font-mono text-[12px] text-textMuted">Select an endpoint to build a request</p>
              </div>
            )}

            {selected && (
              <>
                {/* Endpoint header */}
                <div className="bg-bgSurface border border-border rounded-[8px] p-[16px]">
                  <div className="flex items-center gap-[10px] mb-[8px]">
                    <MethodBadge method={selected.method} />
                    <span className="font-mono text-[13px] text-textPrimary">{selected.path}</span>
                    {selected.requiresAdmin && (
                      <span className="font-mono text-[10px] px-[8px] py-[2px] rounded-[12px] text-purple" style={{ background: 'rgba(192,132,252,0.12)' }}>
                        ADMIN
                      </span>
                    )}
                    {selected.requiresAuth && !selected.requiresAdmin && (
                      <span className="font-mono text-[10px] px-[8px] py-[2px] rounded-[12px] text-blue" style={{ background: 'rgba(96,165,250,0.12)' }}>
                        AUTH
                      </span>
                    )}
                    {!selected.requiresAuth && (
                      <span className="font-mono text-[10px] px-[8px] py-[2px] rounded-[12px] text-textMuted" style={{ background: 'rgba(255,255,255,0.06)' }}>
                        PUBLIC
                      </span>
                    )}
                  </div>

                  {/* Path params */}
                  {extractPathParamNames(selected.path).length > 0 && (
                    <div className="mb-[10px]">
                      <div className="font-mono text-[10px] text-textMuted mb-[6px]">PATH PARAMS</div>
                      <div className="flex flex-col gap-[6px]">
                        {extractPathParamNames(selected.path).map((name) => (
                          <div key={name} className="flex items-center gap-[8px]">
                            <span className="font-mono text-[11px] text-amber w-[100px] shrink-0">:{name}</span>
                            <input
                              value={pathParams[name] ?? ''}
                              onChange={(e) => setPathParams((p) => ({ ...p, [name]: e.target.value }))}
                              className="flex-1 bg-bgRaised border border-border rounded-[4px] px-[10px] py-[5px] font-mono text-[11px] text-textPrimary outline-none focus:border-green"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Query params */}
                  {selected.queryFields.length > 0 && (
                    <div className="mb-[10px]">
                      <div className="font-mono text-[10px] text-textMuted mb-[6px]">QUERY PARAMS</div>
                      <div className="flex flex-col gap-[6px]">
                        {selected.queryFields.map((f) => (
                          <div key={f.name} className="flex items-center gap-[8px]">
                            <span className="font-mono text-[11px] text-textSecondary w-[100px] shrink-0 truncate">
                              {f.name}{f.required && <span className="text-red">*</span>}
                            </span>
                            {f.enumValues ? (
                              <select
                                value={queryParams[f.name] ?? ''}
                                onChange={(e) => setQueryParams((p) => ({ ...p, [f.name]: e.target.value }))}
                                className="flex-1 bg-bgRaised border border-border rounded-[4px] px-[10px] py-[5px] font-mono text-[11px] text-textPrimary outline-none focus:border-green"
                              >
                                <option value="">—</option>
                                {f.enumValues.map((v) => (
                                  <option key={v} value={v}>{v}</option>
                                ))}
                              </select>
                            ) : (
                              <input
                                value={queryParams[f.name] ?? ''}
                                placeholder={f.type}
                                onChange={(e) => setQueryParams((p) => ({ ...p, [f.name]: e.target.value }))}
                                className="flex-1 bg-bgRaised border border-border rounded-[4px] px-[10px] py-[5px] font-mono text-[11px] text-textPrimary placeholder:text-textMuted outline-none focus:border-green"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Body editor */}
                  {['POST', 'PUT', 'PATCH'].includes(selected.method) && (
                    <div className="mb-[10px]">
                      <div className="font-mono text-[10px] text-textMuted mb-[6px]">JSON BODY</div>
                      <textarea
                        value={bodyJson}
                        onChange={(e) => setBodyJson(e.target.value)}
                        rows={8}
                        spellCheck={false}
                        className="w-full bg-bgRaised border border-border rounded-[4px] px-[10px] py-[8px] font-mono text-[11px] text-textPrimary outline-none focus:border-green resize-y"
                      />
                    </div>
                  )}

                  <div className="flex gap-[10px] mt-[14px]">
                    <button
                      onClick={sendRequest}
                      disabled={sending}
                      className="bg-green text-bgBase font-mono text-[12px] font-medium px-[16px] py-[8px] rounded-[6px] border-none cursor-pointer disabled:opacity-50 hover:brightness-110 transition-all"
                    >
                      {sending ? 'sending…' : '▸ Send Request'}
                    </button>
                    <button
                      onClick={copyAsCurl}
                      className="bg-transparent border border-border text-textSecondary font-mono text-[12px] px-[16px] py-[8px] rounded-[6px] cursor-pointer hover:border-borderHover hover:text-textPrimary transition-colors"
                    >
                      copy as cURL
                    </button>
                  </div>
                </div>

                {/* Response */}
                {response && (
                  <div className="bg-bgSurface border border-border rounded-[8px] p-[16px]">
                    <div className="flex items-center gap-[10px] mb-[10px]">
                      <span className="font-mono text-[10px] text-textMuted">RESPONSE</span>
                      {response.status !== null && (
                        <span className={`font-mono text-[11px] ${response.ok ? 'text-green' : 'text-red'}`}>
                          {response.status}
                        </span>
                      )}
                      <span className="font-mono text-[11px] text-textMuted">{response.timeMs}ms</span>
                    </div>
                    {response.error ? (
                      <p className="font-mono text-[12px] text-red">{response.error}</p>
                    ) : (
                      <pre className="font-mono text-[11px] text-textSecondary overflow-x-auto whitespace-pre-wrap bg-bgRaised border border-border rounded-[6px] p-[12px] max-h-[400px] overflow-y-auto">
                        {JSON.stringify(response.body, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminApiExplorer;
