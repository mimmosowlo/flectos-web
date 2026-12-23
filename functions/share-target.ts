// Fail-safe endpoint for Web Share Target requests when the Service Worker is
// not active (e.g. cold install or disabled SW). Never reads, logs, or stores
// shared bodies or query strings on the server.

function redirectHome(): Response {
  return new Response(null, {
    status: 303,
    headers: {
      Location: '/',
      'Cache-Control': 'no-store',
    },
  })
}

export const onRequestPost: PagesFunction = async () => redirectHome()
export const onRequestGet: PagesFunction = async () => redirectHome()
