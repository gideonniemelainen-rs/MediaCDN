// The commands that shape the transport lab's ports on macOS: dummynet pipes (dnctl), pf rules (pfctl) and lo0's MTU (ifconfig).
// Pure: it builds `{ cmd, args, input? }` steps and parses what they print; nothing here runs anything. Everything a step contains
// comes from a validated `Conditions` (shared/src/net-profiles.ts) and the constants below, so no caller-named string is ever
// part of a command. `tools/shape.sh` does the same by hand and stays the manual fallback.
//
// Two pipes, one per direction, so bandwidth can differ: pipe 1 carries what goes to the lab ports (upload), pipe 2 what comes
// from them (download). Each pipe adds half the round trip and the loss, so the round trip and the loss a packet sees round trip
// are as `Conditions` says (and a little higher for loss).

export const LAB_PORTS = Object.freeze([8441, 8442, 8443])
export const ANCHOR = 'mediacdn-lab'
export const PIPE_UP = 1
export const PIPE_DOWN = 2
const PF_CONF = '/etc/pf.conf'

/** `dnctl pipe N config ...` for one direction. A null rate leaves the pipe unlimited (dnctl's default when `bw` is not given). */
export function pipeConfig(pipe, c) {
  const kbps = pipe === PIPE_UP ? c.upKbps : c.downKbps
  return {
    cmd: 'dnctl',
    args: ['pipe', String(pipe), 'config', 'delay', `${Math.round(c.rttMs / 2)}ms`, 'plr', (c.lossPct / 100).toFixed(4), ...(kbps === null ? [] : ['bw', `${kbps}Kbit/s`])],
  }
}

/** The rules that send the lab ports' traffic through the pipes, in pf's syntax. */
export function pfRules() {
  const ports = LAB_PORTS.join(', ')
  return [
    `dummynet in quick proto { tcp, udp } from any to any port { ${ports} } pipe ${PIPE_UP}`,
    `dummynet in quick proto { tcp, udp } from any port { ${ports} } to any pipe ${PIPE_DOWN}`,
  ].join('\n') + '\n'
}

/** The main ruleset with the anchors added: pf only reads an anchor that the main ruleset refers to. */
export const pfMainRuleset = (pfConf) => `${pfConf.replace(/\n?$/, '\n')}dummynet-anchor "${ANCHOR}"\nanchor "${ANCHOR}"\n`

/** What turns shaping on from nothing. `mtu` (the lo0 MTU wanted, or null) is set first. */
export function onSteps(c, { pfConf }) {
  return [
    ...(c.mtu === null ? [] : [{ cmd: 'ifconfig', args: ['lo0', 'mtu', String(c.mtu)], what: 'set the loopback MTU' }]),
    { ...pipeConfig(PIPE_UP, c), what: 'configure the upload pipe' },
    { ...pipeConfig(PIPE_DOWN, c), what: 'configure the download pipe' },
    { cmd: 'pfctl', args: ['-q', '-f', '-'], input: pfMainRuleset(pfConf), what: 'load the anchors into the main ruleset' },
    { cmd: 'pfctl', args: ['-q', '-a', ANCHOR, '-f', '-'], input: pfRules(), what: 'load the lab rules' },
    { cmd: 'pfctl', args: ['-E'], what: 'enable pf', captureToken: true },
  ]
}

/** What changes conditions while shaping is already on: the live pipes are reconfigured in place, and the MTU if it differs. */
export function updateSteps(c, previous) {
  const mtuChanged = c.mtu !== previous.mtu
  return [
    ...(mtuChanged && c.mtu !== null ? [{ cmd: 'ifconfig', args: ['lo0', 'mtu', String(c.mtu)], what: 'set the loopback MTU' }] : []),
    { ...pipeConfig(PIPE_UP, c), what: 'reconfigure the upload pipe' },
    { ...pipeConfig(PIPE_DOWN, c), what: 'reconfigure the download pipe' },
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
