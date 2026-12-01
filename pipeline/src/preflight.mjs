// Is the lab ready for a demo? The things a scenario needs that are outside the app, each checked and, when missing, said with the
// command that fixes it. A scenario that starts without them fails in ways that look like bugs (Shaka error 1002 when Caddy is not
// listening), so they are checked before, not after. The page adds the one check only it can make: that the titles are loaded.
import { connect } from 'node:net'
import { LAB_PORTS } from '../../shared/src/net-profiles.ts'

export const CADDY_COMMAND = 'caddy run --config infra/local/Caddyfile --adapter caddyfile'
export const ORIGIN_COMMAND = 'scripts/dev.sh'

/** Whether something accepts a TCP connection on this port of this machine. */
export const tcpProbe = (port, timeoutMs = 800) =>
  new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (ok) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })

/**
 * `network` is the helper's client (network.mjs). `probe(port)` is injected so the checks are tested without sockets.
 * `check()` resolves to `{ ready, checks: [{ id, label, state: 'ok' | 'warn' | 'fail', detail, fix? }] }`; ready means no failure.
 */
export function createPreflight({ network, probe = tcpProbe, ports = LAB_PORTS, originPort = 8788 }) {
  return {
    async check() {
      const [helper, origin, ...lab] = await Promise.all([network.status(), probe(originPort), ...ports.map((p) => probe(p))])
      const checks = []

      if (!helper.body.available) {
        checks.push({ id: 'helper', label: 'Network helper', state: 'fail', detail: helper.body.reason ?? 'not running', fix: helper.body.start })
      } else {
        checks.push({ id: 'helper', label: 'Network helper', state: 'ok', detail: 'running' })
        checks.push(
          helper.body.active
            ? { id: 'shaping', label: 'Shaping is off', state: 'warn', detail: 'it is on now; a scenario takes over and Reset turns it off' }
            : { id: 'shaping', label: 'Shaping is off', state: 'ok', detail: 'the network is as it is' },
        )
      }

      const down = ports.filter((_, i) => !lab[i])
      checks.push(
        down.length === 0
          ? { id: 'lab', label: 'Lab listeners (Caddy)', state: 'ok', detail: `listening on ${ports.join(', ')}` }
          : { id: 'lab', label: 'Lab listeners (Caddy)', state: 'fail', detail: `nothing listening on ${down.join(', ')}: the HTTP/1.1, HTTP/2 and HTTP/3 players would fail with Shaka error 1002`, fix: CADDY_COMMAND },
      )
      checks.push(
        origin
          ? { id: 'origin', label: 'Local origin', state: 'ok', detail: `listening on ${originPort}` }
          : { id: 'origin', label: 'Local origin', state: 'fail', detail: `nothing listening on ${originPort}: there is no video to play`, fix: ORIGIN_COMMAND },
      )
      return { ready: checks.every((c) => c.state !== 'fail'), checks }
    },
  }
}
