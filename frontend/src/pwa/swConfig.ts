/**
 * Shared Workbox Service Worker configuration used by VitePWA and verified by unit tests.
 *
 * IMPORTANT: `shouldHandleAppNavigation` is serialized verbatim into `dist/sw.js` by
 * Workbox (`fn.toString()`), so it must remain completely self-contained with no outer
 * variable references.
 */

export const APP_SHELL_HEADER_NAME = 'X-App-Shell';
export const APP_SHELL_HEADER_VALUE = 'yeah-buddy';
export const APP_SHELL_CACHE_NAME = 'html-shell-cache';

export function shouldHandleAppNavigation({
  request,
  url,
}: {
  request: { mode: string };
  url: { pathname: string };
}): boolean {
  return (
    request.mode === 'navigate' &&
    !url.pathname.startsWith('/api/') &&
    !url.pathname.startsWith('/cdn-cgi/') &&
    !url.pathname.startsWith('/reauth')
  );
}

export const PWA_WORKBOX_CONFIG = {
  // Precache static hashed assets & icons, but NOT index.html so online navigations
  // always hit the network first (allowing Cloudflare Access / proxy-auth redirects).
  globPatterns: ['**/*.{js,css,ico,png,svg,woff2}'],
  globIgnores: ['**/index.html'],
  cleanupOutdatedCaches: true,
  clientsClaim: true,
  skipWaiting: true,
  navigateFallback: null as null,
  runtimeCaching: [
    {
      urlPattern: shouldHandleAppNavigation,
      handler: 'NetworkFirst' as const,
      options: {
        cacheName: APP_SHELL_CACHE_NAME,
        networkTimeoutSeconds: 4,
        cacheableResponse: {
          statuses: [200],
          headers: {
            [APP_SHELL_HEADER_NAME]: APP_SHELL_HEADER_VALUE,
          },
        },
      },
    },
  ],
};
