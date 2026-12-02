// There is no router: each page is a pathname. Links are plain anchors, so every navigation is a full page load.
export type RouteId = 'player' | 'bench' | 'upload' | 'titles' | 'analysis' | 'settings' | 'workflows'

export const ROUTES: { id: RouteId; path: string; label: string }[] = [
  { id: 'player', path: '/', label: 'Player' },
  { id: 'bench', path: '/bench/', label: 'Benchmark' },
  { id: 'upload', path: '/upload/', label: 'Upload' },
  { id: 'titles', path: '/titles/', label: 'Titles' },
  { id: 'analysis', path: '/analysis/', label: 'Analysis' },
  { id: 'workflows', path: '/workflows/', label: 'Workflows' },
  { id: 'settings', path: '/settings/', label: 'Settings' },
]

/** The page for a pathname; anything unrecognised is the player. A trailing slash is optional. */
export function routeFor(pathname: string): RouteId {
  const clean = pathname.replace(/\/+$/, '')
  return ROUTES.find((r) => r.path !== '/' && r.path.replace(/\/$/, '') === clean)?.id ?? 'player'
}
