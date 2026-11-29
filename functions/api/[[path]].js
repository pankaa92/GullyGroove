export function onRequest() {
  return new Response('API endpoints are not active on static Cloudflare Pages hosting.', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
