import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ANCHOR, LAB_PORTS, pipeLayout, countPipes, countRules, offSteps, onSteps, parseMtu, parseToken, pfMainRuleset, pfRules, pipeConfig, readbackSteps, updateSteps } from './shape-steps.mjs'

const c = (over = {}) => ({ rttMs: 80, lossPct: 1, downKbps: null, upKbps: null, mtu: null, ...over })
const line = (s) => [s.cmd, ...s.args].join(' ')

describe('pipes', () => {
  test('each pipe takes half the round trip and the loss, and no bandwidth means unlimited', () => {
    assert.equal(line(pipeConfig(1, c())), 'dnctl pipe 1 config delay 40ms plr 0.0100')
    assert.equal(line(pipeConfig(2, c({ rttMs: 150, lossPct: 0.5 }))), 'dnctl pipe 2 config delay 75ms plr 0.0050')
  })
  test('upload and download have their own bandwidth', () => {
    const k = c({ downKbps: 1600, upKbps: 768 })
    assert.match(line(pipeConfig(1, k)), /bw 768Kbit\/s$/)
    assert.match(line(pipeConfig(2, k)), /bw 1600Kbit\/s$/)
    assert.doesNotMatch(line(pipeConfig(1, c({ downKbps: 1600 }))), /bw/, 'down is not up')
  })
  test('an odd round trip rounds to a whole millisecond each way', () => {
    assert.match(line(pipeConfig(1, c({ rttMs: 3 }))), /delay 2ms/)
  })
})

describe('rules', () => {
  test('only the lab ports, in both directions, through different pipes', () => {
    const r = pfRules().trim().split('\n')
    assert.equal(r.length, 2)
    assert.match(r[0], /to any port \{ 8441, 8442, 8443 \} pipe 1$/)
    assert.match(r[1], /from any port \{ 8441, 8442, 8443 \} to any pipe 2$/)
    assert.deepEqual([...LAB_PORTS], [8441, 8442, 8443])
  })
  test('the main ruleset keeps what was there and refers to the anchors', () => {
    const m = pfMainRuleset('scrub-anchor "x"\nanchor "y"')
    assert.ok(m.startsWith('scrub-anchor "x"\nanchor "y"\n'))
    assert.match(m, new RegExp(`dummynet-anchor "${ANCHOR}"\\nanchor "${ANCHOR}"\\n$`))
  })
})

describe('a link of its own per port', () => {
  test('each port gets its own pair of pipes, odd up and even down', () => {
    assert.deepEqual(pipeLayout('own'), [{ up: 1, down: 2, ports: [8441] }, { up: 3, down: 4, ports: [8442] }, { up: 5, down: 6, ports: [8443] }])
    assert.deepEqual(pipeLayout('shared'), [{ up: 1, down: 2, ports: [8441, 8442, 8443] }])
    assert.deepEqual(pipeLayout(), pipeLayout('shared'))
  })
  test('six rules, each port through its own pipes, and the shared rules are unchanged', () => {
    const r = pfRules('own').trim().split('\n')
    assert.equal(r.length, 6)
    assert.match(r[2], /to any port \{ 8442 \} pipe 3$/)
    assert.match(r[5], /from any port \{ 8443 \} to any pipe 6$/)
    assert.equal(pfRules('shared'), pfRules())
  })
  test('every pipe is configured with the conditions, and the direction follows the pipe number', () => {
    const steps = onSteps(c({ downKbps: 1000, upKbps: 500 }), { pfConf: '', link: 'own' }).filter((s) => s.cmd === 'dnctl').map(line)
    assert.equal(steps.length, 6)
    assert.deepEqual(steps.filter((l) => /bw 500Kbit/.test(l)).map((l) => l.split(' ')[2]), ['1', '3', '5'])
    assert.deepEqual(steps.filter((l) => /bw 1000Kbit/.test(l)).map((l) => l.split(' ')[2]), ['2', '4', '6'])
    assert.equal(updateSteps(c(), c(), 'own').filter((s) => s.cmd === 'dnctl').length, 6)
  })
})

describe('turning on', () => {
  test('pipes first, then the rules, then enabling pf, with the MTU before all if asked', () => {
    const steps = onSteps(c({ mtu: 1500 }), { pfConf: 'x\n' })
    assert.deepEqual(steps.map(line), [
      'ifconfig lo0 mtu 1500',
      'dnctl pipe 1 config delay 40ms plr 0.0100',
      'dnctl pipe 2 config delay 40ms plr 0.0100',
      'pfctl -q -f -',
      `pfctl -q -a ${ANCHOR} -f -`,
      'pfctl -E',
    ])
    assert.ok(steps[3].input.includes('dummynet-anchor'))
    assert.equal(steps.at(-1).captureToken, true)
    assert.equal(onSteps(c(), { pfConf: '' })[0].cmd, 'dnctl', 'no MTU step when there is no MTU')
  })
  test('every step is a command and an argument list, never a string to be split by a shell', () => {
    for (const s of [...onSteps(c({ mtu: 1500, downKbps: 5 + 8 }), { pfConf: '' }), ...offSteps({ token: '9', originalMtu: 16384 }), ...updateSteps(c({ mtu: 1500 }), c()), ...readbackSteps()]) {
      assert.equal(typeof s.cmd, 'string')
      assert.ok(!/\s/.test(s.cmd), s.cmd)
      assert.ok(Array.isArray(s.args) && s.args.every((a) => typeof a === 'string'))
    }
  })
})

describe('changing while on', () => {
  test('reconfigures the pipes in place and touches nothing else', () => {
    assert.deepEqual(updateSteps(c({ downKbps: 1000 }), c()).map(line), ['dnctl pipe 1 config delay 40ms plr 0.0100', 'dnctl pipe 2 config delay 40ms plr 0.0100 bw 1000Kbit/s'])
  })
  test('sets the MTU only when it changed, and leaves restoring it to turning off', () => {
    assert.equal(updateSteps(c({ mtu: 1500 }), c({ mtu: 1500 })).length, 2)
    assert.equal(updateSteps(c({ mtu: 1400 }), c({ mtu: 1500 }))[0].args.join(' '), 'lo0 mtu 1400')
    assert.equal(updateSteps(c({ mtu: null }), c({ mtu: 1500 })).length, 2)
  })
})

describe('turning off', () => {
  test('flushes the rules and pipes, restores pf and what was changed', () => {
    assert.deepEqual(offSteps({ token: '77', originalMtu: 16384 }).map(line), [
      `pfctl -a ${ANCHOR} -F all`, 'dnctl -q flush', 'pfctl -q -f /etc/pf.conf', 'pfctl -q -X 77', 'ifconfig lo0 mtu 16384',
    ])
  })
  test('without a token or an MTU to put back it does only what it can', () => {
    assert.equal(offSteps().length, 3)
  })
  test('a token is passed as one argument, whatever it holds', () => {
    assert.deepEqual(offSteps({ token: '1; rm -rf /' }).at(-1).args, ['-q', '-X', '1; rm -rf /'])
  })
})

describe('reading output', () => {
  test('the pf token, the MTU, the pipes and the rules', () => {
    assert.equal(parseToken('pf enabled\nToken : 12345678\n'), '12345678')
    assert.equal(parseToken('no token here'), null)
    assert.equal(parseMtu('lo0: flags=8049<UP> mtu 16384\n\tinet 127.0.0.1'), 16384)
    assert.equal(parseMtu('nothing'), null)
    assert.equal(countPipes('00001: unlimited  0 ms burst 0\nq131073 50 sl.\n00002: 1.600 Mbit/s 75 ms burst 0\n'), 2)
    assert.equal(countPipes(''), 0)
    assert.equal(countRules('dummynet in quick proto { tcp, udp } from any to any port { 1 } pipe 1\n  dummynet in quick x pipe 2\nother'), 2)
  })
})
