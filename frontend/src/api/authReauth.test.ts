import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudflareAuthExpiredError, api, subscribeAuthExpired } from './client';
import {
  APP_SHELL_HEADER_NAME,
  APP_SHELL_HEADER_VALUE,
  PWA_WORKBOX_CONFIG,
  shouldHandleAppNavigation,
} from '../pwa/swConfig';

function mockResponse(opts: {
  status?: number;
  type?: ResponseType;
  headers?: Record<string, string>;
  body?: string;
  redirected?: boolean;
  url?: string;
}): Response {
  const headers = new Headers(opts.headers);
  return {
    ok: (opts.status ?? 200) >= 200 && (opts.status ?? 200) < 300,
    status: opts.status ?? 200,
    type: opts.type ?? 'basic',
    redirected: opts.redirected ?? false,
    url: opts.url ?? 'https://gym.example.com/api/workouts/next',
    headers,
    json: async () => JSON.parse(opts.body ?? '{}'),
    text: async () => opts.body ?? '',
    blob: async () => new Blob([opts.body ?? '']),
  } as unknown as Response;
}

describe('API client reverse-proxy / Cloudflare Access auth expiration detection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('detects opaqueredirect (status 0) from Cloudflare Access and fires auth-expired listeners', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      mockResponse({ type: 'opaqueredirect', status: 0 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const onExpired = vi.fn();
    const unsub = subscribeAuthExpired(onExpired);

    try {
      await expect(api.getNextWorkout()).rejects.toBeInstanceOf(CloudflareAuthExpiredError);
      expect(onExpired).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/workouts/next',
        expect.objectContaining({
          credentials: 'same-origin',
          redirect: 'manual',
        }),
      );
    } finally {
      unsub();
    }
  });

  it('detects explicit 302 redirect to cloudflareaccess.com', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockResponse({
          status: 302,
          headers: {
            location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login/gym.example.com',
          },
        }),
      ),
    );

    const onExpired = vi.fn();
    const unsub = subscribeAuthExpired(onExpired);

    try {
      await expect(api.getActiveWorkout()).rejects.toBeInstanceOf(CloudflareAuthExpiredError);
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it('detects 200 OK HTML login/challenge response returned on /api/*', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockResponse({
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
          body: '<!doctype html><html><body>Cloudflare Access Sign In</body></html>',
        }),
      ),
    );

    const onExpired = vi.fn();
    const unsub = subscribeAuthExpired(onExpired);

    try {
      await expect(api.getStatsSummary()).rejects.toBeInstanceOf(CloudflareAuthExpiredError);
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it('detects expired auth during JSON/SQLite export downloads without triggering a file save', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(mockResponse({ type: 'opaqueredirect', status: 0 })),
    );

    const onExpired = vi.fn();
    const unsub = subscribeAuthExpired(onExpired);

    try {
      await expect(api.downloadExport('sqlite')).rejects.toBeInstanceOf(
        CloudflareAuthExpiredError,
      );
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });

  it('returns parsed JSON and does not notify auth-expired on valid authenticated responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockResponse({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'ok', db: 'connected' }),
        }),
      ),
    );

    const onExpired = vi.fn();
    const unsub = subscribeAuthExpired(onExpired);

    try {
      const health = await api.getHealth();
      expect(health).toEqual({ status: 'ok', db: 'connected' });
      expect(onExpired).not.toHaveBeenCalled();
    } finally {
      unsub();
    }
  });

  it('sends DELETE for bonus set removal and handles expired proxy auth cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        mockResponse({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session_id: 7, logs: [] }),
        }),
      )
      .mockResolvedValueOnce(mockResponse({ type: 'opaqueredirect', status: 0 }));
    vi.stubGlobal('fetch', fetchMock);

    const onExpired = vi.fn();
    const unsub = subscribeAuthExpired(onExpired);

    try {
      const ok = await api.deleteWorkoutLog(7, 12, 4);
      expect(ok).toEqual({ session_id: 7, logs: [] });
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        '/api/workouts/7/logs/12/4',
        expect.objectContaining({
          method: 'DELETE',
          credentials: 'same-origin',
          redirect: 'manual',
        }),
      );
      expect(onExpired).not.toHaveBeenCalled();

      await expect(api.deleteWorkoutLog(7, 12, 5)).rejects.toBeInstanceOf(
        CloudflareAuthExpiredError,
      );
      expect(onExpired).toHaveBeenCalledTimes(1);
    } finally {
      unsub();
    }
  });
});

describe('Service Worker navigation & re-authentication mock simulation', () => {
  it('excludes index.html from precaching and disables cache-only navigateFallback', () => {
    expect(PWA_WORKBOX_CONFIG.globIgnores).toContain('**/index.html');
    expect(PWA_WORKBOX_CONFIG.globPatterns.join(',')).not.toContain('html');
    expect(PWA_WORKBOX_CONFIG.navigateFallback).toBeNull();
  });

  it('bypasses /reauth, /cdn-cgi/*, and /api/* completely while matching normal app navigations', () => {
    expect(
      shouldHandleAppNavigation({
        request: { mode: 'navigate' },
        url: { pathname: '/' },
      }),
    ).toBe(true);

    expect(
      shouldHandleAppNavigation({
        request: { mode: 'navigate' },
        url: { pathname: '/reauth' },
      }),
    ).toBe(false);

    expect(
      shouldHandleAppNavigation({
        request: { mode: 'navigate' },
        url: { pathname: '/cdn-cgi/access/login' },
      }),
    ).toBe(false);

    expect(
      shouldHandleAppNavigation({
        request: { mode: 'navigate' },
        url: { pathname: '/api/workouts/next' },
      }),
    ).toBe(false);

    expect(
      shouldHandleAppNavigation({
        request: { mode: 'cors' },
        url: { pathname: '/' },
      }),
    ).toBe(false);
  });

  it('prevents infinite reload loops on expired Cloudflare Access while preserving offline fallback', async () => {
    // Minimal simulation of Workbox NetworkFirst + CacheableResponsePlugin using PWA_WORKBOX_CONFIG
    const rule = PWA_WORKBOX_CONFIG.runtimeCaching[0];
    const cache = new Map<string, Response>();

    let isOnline = true;
    let cfCookieValid = true;
    let inlineHtmlLoginMode = false;

    const mockNetwork = async (pathname: string): Promise<Response> => {
      if (!isOnline) {
        throw new TypeError('Failed to fetch');
      }
      if (!cfCookieValid) {
        if (inlineHtmlLoginMode) {
          // Reverse proxy returning 200 HTML login page WITHOUT X-App-Shell header
          return mockResponse({
            status: 200,
            headers: { 'content-type': 'text/html' },
            body: '<html><body>Proxy Sign In</body></html>',
          });
        }
        // Standard Cloudflare Access 302 -> opaqueredirect
        return mockResponse({ type: 'opaqueredirect', status: 0 });
      }
      if (pathname === '/reauth') {
        return mockResponse({
          status: 302,
          headers: { location: '/', 'cache-control': 'no-store' },
        });
      }
      return mockResponse({
        status: 200,
        headers: {
          'content-type': 'text/html',
          'cache-control': 'no-cache',
          [APP_SHELL_HEADER_NAME]: APP_SHELL_HEADER_VALUE,
        },
        body: '<!doctype html><html><body>Yeah!Buddy App Shell</body></html>',
      });
    };

    const isCacheable = (res: Response): boolean => {
      const cfg = rule.options.cacheableResponse;
      if (!cfg.statuses.includes(res.status)) return false;
      for (const [k, v] of Object.entries(cfg.headers)) {
        if (res.headers.get(k) !== v) return false;
      }
      return true;
    };

    const navigate = async (pathname: string): Promise<{ interceptedBySW: boolean; response: Response }> => {
      const matched = rule.urlPattern({
        request: { mode: 'navigate' },
        url: { pathname },
      });
      if (!matched) {
        // Browser handles natively without Service Worker involvement
        return { interceptedBySW: false, response: await mockNetwork(pathname) };
      }
      // NetworkFirst strategy
      try {
        const netRes = await mockNetwork(pathname);
        if (isCacheable(netRes)) {
          cache.set(pathname, netRes);
        }
        return { interceptedBySW: true, response: netRes };
      } catch {
        const cached = cache.get(pathname);
        if (!cached) throw new Error('Offline and no cached shell');
        return { interceptedBySW: true, response: cached };
      }
    };

    // 1. Online + authenticated visit populates html-shell-cache
    const firstVisit = await navigate('/');
    expect(firstVisit.interceptedBySW).toBe(true);
    expect(firstVisit.response.status).toBe(200);
    expect(cache.has('/')).toBe(true);

    // 2. Offline at the gym still boots from cached app shell
    isOnline = false;
    const offlineVisit = await navigate('/');
    expect(offlineVisit.response.status).toBe(200);
    expect(await offlineVisit.response.text()).toContain('Yeah!Buddy App Shell');

    // 3. Back online, Cloudflare Access cookie expires -> GET / returns redirect (NOT cached index.html!)
    isOnline = true;
    cfCookieValid = false;
    const expiredVisit = await navigate('/');
    expect(expiredVisit.response.type).toBe('opaqueredirect');
    // Cached app shell remains intact and unpoisoned by the redirect
    expect(await cache.get('/')?.text()).toContain('Yeah!Buddy App Shell');

    // 4. Inline 200 HTML proxy login page is shown to user and NEVER poisons html-shell-cache
    inlineHtmlLoginMode = true;
    const inlineLoginVisit = await navigate('/');
    expect(await inlineLoginVisit.response.text()).toContain('Proxy Sign In');
    expect(await cache.get('/')?.text()).toContain('Yeah!Buddy App Shell');

    // 5. Mid-workout "Reload & Sign In" button navigates to /reauth -> completely bypasses SW
    inlineHtmlLoginMode = false;
    const reauthExpired = await navigate('/reauth');
    expect(reauthExpired.interceptedBySW).toBe(false);
    expect(reauthExpired.response.type).toBe('opaqueredirect');

    // 6. User finishes Cloudflare login -> /reauth reaches FastAPI and redirects to /
    cfCookieValid = true;
    const reauthAuthenticated = await navigate('/reauth');
    expect(reauthAuthenticated.interceptedBySW).toBe(false);
    expect(reauthAuthenticated.response.status).toBe(302);
    expect(reauthAuthenticated.response.headers.get('location')).toBe('/');
  });
});
