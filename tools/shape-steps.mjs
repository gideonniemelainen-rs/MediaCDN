// The commands that shape the transport lab's ports on macOS: dummynet pipes (dnctl), pf rules (pfctl) and lo0's MTU (ifconfig).
// Pure: it builds `{ cmd, args, input? }` steps and parses what they print; nothing here runs anything. Everything a step contains
// comes from a validated `Conditions` (shared/src/net-profiles.ts) and the constants below, so no caller-named string is ever
// part of a command. `tools/shape.sh` does the same by hand and stays the manual fallback.
//
// Two pipes per link, one per direction, so bandwidth can differ: an odd pipe carries what goes to the lab ports (upload), the even
// one after it what comes from them (download). Shared: pipes 1 and 2 for all ports. Own: 1 and 2 for 8441, 3 and 4 for 8442,
// 5 and 6 for 8443, each configured with the same conditions, so players on different ports do not compete. Each pipe adds half the round trip and the loss, so the round trip and the loss a packet sees round trip
// are as `Conditions` says (and a little higher for loss).

import { LAB_PORTS as PORTS } from '../shared/src/net-profiles.ts'

export const LAB_PORTS = Object.freeze([...PORTS])
export const ANCHOR = 'mediacdn-lab'
export const PIPE_UP = 1
export const PIPE_DOWN = 2
const PF_CONF = '/etc/pf.conf'

/** The pipes of a link mode: each `{ up, down, ports }`, the ports being the lab ports whose traffic goes through that pair. */
export function pipeLayout(link = 'shared') {
  if (link === 'own') return LAB_PORTS.map((port, i) => ({ up: 2 * i + 1, down: 2 * i + 2, ports: [port] }))
  return [{ up: PIPE_UP, down: PIPE_DOWN, ports: [...LAB_PORTS] }]
}

/** `dnctl pipe N config ...` for one direction (odd pipes are upload). A null rate leaves the pipe unlimited (dnctl's default when `bw` is not given). */
export function pipeConfig(pipe, c) {
  const kbps = pipe % 2 === 1 ? c.upKbps : c.downKbps
  return {
    cmd: 'dnctl',
    args: ['pipe', String(pipe), 'config', 'delay', `${Math.round(c.rttMs / 2)}ms`, 'plr', (c.lossPct / 100).toFixed(4), ...(kbps === null ? [] : ['bw', `${kbps}Kbit/s`])],
  }
}

/** The rules that send the lab ports' traffic through the pipes, in pf's syntax. */
export function pfRules(link = 'shared') {
  return pipeLayout(link).flatMap(({ up, down, ports }) => {
    const list = ports.join(', ')
    return [
      `dummynet in quick proto { tcp, udp } from any to any port { ${list} } pipe ${up}`,
      `dummynet in quick proto { tcp, udp } from any port { ${list} } to any pipe ${down}`,
    ]
  }).join('\n') + '\n'
}

/** The pipe configurations of a link mode for some conditions; `verb` says whether they are made or changed. */
const pipeSteps = (c, link, verb) => pipeLayout(link).flatMap(({ up, down }) => [
  { ...pipeConfig(up, c), what: `${verb} the upload pipe${link === 'own' ? ` ${up}` : ''}` },
  { ...pipeConfig(down, c), what: `${verb} the download pipe${link === 'own' ? ` ${down}` : ''}` },
])

/** The main ruleset with the anchors added: pf only reads an anchor that the main ruleset refers to. */
export const pfMainRuleset = (pfConf) => `${pfConf.replace(/\n?$/, '\n')}dummynet-anchor "${ANCHOR}"\nanchor "${ANCHOR}"\n`

/** What turns shaping on from nothing. `mtu` (the lo0 MTU wanted, or null) is set first. */
export function onSteps(c, { pfConf, link = 'shared' }) {
  return [
    ...(c.mtu === null ? [] : [{ cmd: 'ifconfig', args: ['lo0', 'mtu', String(c.mtu)], what: 'set the loopback MTU' }]),
    ...pipeSteps(c, link, 'configure'),
    { cmd: 'pfctl', args: ['-q', '-f', '-'], input: pfMainRuleset(pfConf), what: 'load the anchors into the main ruleset' },
    { cmd: 'pfctl', args: ['-q', '-a', ANCHOR, '-f', '-'], input: pfRules(link), what: 'load the lab rules' },
    { cmd: 'pfctl', args: ['-E'], what: 'enable pf', captureToken: true },
  ]
}

/** What changes conditions while shaping is already on: the live pipes are reconfigured in place, and the MTU if it differs. */
export function updateSteps(c, previous, link = 'shared') {
  const mtuChanged = c.mtu !== previous.mtu
  return [
    ...(mtuChanged && c.mtu !== null ? [{ cmd: 'ifconfig', args: ['lo0', 'mtu', String(c.mtu)], what: 'set the loopback MTU' }] : []),
    ...pipeSteps(c, link, 'reconfigure'),
  ]
}

/**
 * What turns shaping off. Every step is attempted even when one fails, and each failure is reported: a step that fails silently
 * leaves the machine's loopback shaped.
 */
export function offSteps({ token = null, originalMtu = null } = {}) {
  return [
    { cmd: 'pfctl', args: ['-a', ANCHOR, '-F', 'all'], what: 'flush the lab rules' },
    { cmd: 'dnctl', args: ['-q', 'flush'], what: 'remove the pipes' },
    { cmd: 'pfctl', args: ['-q', '-f', PF_CONF], what: 'restore the main ruleset' },
    ...(token ? [{ cmd: 'pfctl', args: ['-q', '-X', String(token)], what: 'release pf' }] : []),
    ...(originalMtu ? [{ cmd: 'ifconfig', args: ['lo0', 'mtu', String(originalMtu)], what: 'restore the loopback MTU' }] : []),
  ]
}

/** What reads back what is really applied. */
export const readbackSteps = () => [
  { cmd: 'dnctl', args: ['list'], what: 'list the pipes', key: 'pipes' },
  { cmd: 'pfctl', args: ['-a', ANCHOR, '-s', 'rules'], what: 'list the lab rules', key: 'rules' },
  { cmd: 'ifconfig', args: ['lo0'], what: 'read the loopback MTU', key: 'lo0' },
]
export const pfConfStep = () => ({ cmd: 'cat', args: [PF_CONF], what: 'read the main ruleset' })
export const mtuStep = () => ({ cmd: 'ifconfig', args: ['lo0'], what: 'read the loopback MTU' })

// --- reading output --------------------------------------------------------------------------------------------------------

/** The pf token `pfctl -E` prints ("Token : 123"), or null. */
export const parseToken = (text) => /Token\s*:\s*(\d+)/.exec(text)?.[1] ?? null
/** lo0's MTU from `ifconfig lo0`, or null. */
export const parseMtu = (text) => {
  const m = /\bmtu\s+(\d+)/.exec(text)
  return m ? Number(m[1]) : null
}
/** How many pipes `dnctl list` shows (its lines start with the five-digit pipe number). */
export const countPipes = (text) => text.split('\n').filter((l) => /^\d{5}:/.test(l)).length
/** How many dummynet rules the anchor holds. */
export const countRules = (text) => text.split('\n').filter((l) => /^dummynet\b/.test(l.trim())).length
