// The scenarios the Benchmark mode can run under "Network conditions": a layout of quadrants, a schedule of network changes, and the
// words that go with each moment. Data, not code, so they are validated by tests and a new one is a new entry.
//
// Two rules the data keeps, and the tests check:
//   - a schedule never contains an unshaped step: the helper turns shaping off for one, which also forgets the link mode;
//   - a caption says what is happening and why it matters, and never claims an outcome: what a player did is on its own overlay, and
//     what a protocol does under loss is written here only after a rehearsal has shown it.
import type { LinkMode, ScheduleStep } from '@shared/net-profiles.ts'
import type { LayoutSlot } from './layouts'
import type { Compare } from './mode'

export interface Caption {
  atSec: number
  text: string
}

export interface Scenario {
  id: 'baseline' | 'worse' | 'loss' | 'formats'
  /** The Benchmark comparison this scenario belongs to. */
  compare: Compare
  title: string
  /** For the audience, before it starts: what is about to be shown and what to watch. */
  intro: string
  slots: LayoutSlot[]
  /** `own`: each lab port has a link of its own; `shared`: players compete for one. */
  link: LinkMode
  steps: ScheduleStep[]
  captions: Caption[]
  durationSec: number
}

const hls = (over: Partial<LayoutSlot> = {}): LayoutSlot => ({ entry: 'bbb', delivery: 'local', transport: 'h2', format: 'hls', ...over })
const dash = (over: Partial<LayoutSlot> = {}): LayoutSlot => hls({ format: 'dash', ...over })

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'baseline',
    compare: 'network',
    title: 'A healthy connection',
    intro: 'Four players start the same video over a good connection. This is what normal looks like, to compare the next scenarios with.',
    slots: [hls(), dash(), hls(), dash()].map((s) => ({ ...s, pinned: false })),
    link: 'shared',
    steps: [{ atSec: 0, profile: 'broadband' }],
    captions: [
      { atSec: 0, text: 'Four players start the same video. Each one asks the server for a few seconds of video at a time.' },
      { atSec: 10, text: 'On a healthy connection they all settle on the sharpest picture.' },
    ],
    durationSec: 30,
  },
  {
    id: 'worse',
    compare: 'network',
    title: 'Your network gets worse',
    intro: 'Four players share one connection. Two adapt to it; two are forced to always play the sharpest picture. Then the connection gets much slower, and later recovers.',
    slots: [hls({ pinned: false }), dash({ pinned: false }), hls({ pinned: true }), dash({ pinned: true })],
    link: 'shared',
    // The dip is sized from the ladder (bbb: 360p 0.93 Mbps, 720p 2.93 Mbps) and the four players sharing it: 6 Mbps is 1.5 each, enough
    // for the 360p rung and not for 720p, so an adaptive player steps down and keeps playing and a pinned one cannot. (2 Mbps was 0.5 each,
    // below the lowest rung: every player froze, the adaptive ones first, because the pinned ones had buffered ahead.)
    steps: [
      { atSec: 0, profile: 'broadband' },
      { atSec: 20, conditions: { rttMs: 60, lossPct: 0, downKbps: 6_000, upKbps: 6_000, mtu: 1500 } },
      { atSec: 50, profile: 'broadband' },
    ],
    captions: [
      { atSec: 0, text: 'Top two: adaptive players, they can switch to a softer picture. Bottom two: pinned to the sharpest picture, they cannot.' },
      { atSec: 20, text: 'The connection just got much slower, like walking into a basement. Watch what each player does about it.' },
      { atSec: 50, text: 'The connection recovers. Do the players that dropped in quality come back up?' },
    ],
    durationSec: 80,
  },
  {
    id: 'loss',
    compare: 'network',
    title: 'Packet loss and the connection type',
    intro: 'The same video over three connection types, each on a link of its own, with a plain unshaped connection for reference. Then the network starts losing data.',
    slots: [
      hls({ transport: 'h1' }),
      hls({ transport: 'h2' }),
      hls({ transport: 'h3' }),
      hls({ transport: null }),
    ].map((s) => ({ ...s, pinned: false })),
    link: 'own',
    steps: [
      { atSec: 0, profile: 'broadband' },
      { atSec: 20, conditions: { rttMs: 60, lossPct: 2, downKbps: null, upKbps: null, mtu: 1500 } },
      { atSec: 60, profile: 'broadband' },
    ],
    captions: [
      { atSec: 0, text: 'Same video, three connection types (HTTP/1.1, HTTP/2, HTTP/3), each on its own link. The fourth is a plain connection with nothing wrong with it.' },
      { atSec: 20, text: 'Now 2 out of every 100 pieces of data get lost on the way and have to be sent again, like letters lost in the post.' },
      { atSec: 60, text: 'The losses stop and the network is healthy again.' },
    ],
    durationSec: 80,
  },
  {
    id: 'formats',
    compare: 'formats',
    title: 'Many pieces or one big file',
    intro:
      'The same video four ways on one shared connection. Two players fetch it in many small pieces and can switch picture quality between pieces (HLS and DASH). Two fetch one big file at one fixed quality (an MP4; the second copy has its table of contents at the end of the file instead of the start). Then the connection gets much slower, and later recovers.',
    slots: [hls(), dash(), hls({ format: 'mp4' }), hls({ format: 'mp4-moovlast' })].map((s) => ({ ...s, pinned: false })),
    link: 'shared',
    // Sized as in 'worse' (1.5 Mbps each: the 360p rung fits, the 720p file does not). The dip is longer because a browser buffers a big file
    // well ahead: the rehearsal decides how long it takes to be felt.
    steps: [
      { atSec: 0, profile: 'broadband' },
      { atSec: 20, conditions: { rttMs: 60, lossPct: 0, downKbps: 6_000, upKbps: 6_000, mtu: 1500 } },
      { atSec: 70, profile: 'broadband' },
    ],
    captions: [
      { atSec: 0, text: 'Top two: the video in many small pieces, a player can change picture quality between them. Bottom two: one big file at one fixed quality.' },
      { atSec: 20, text: 'The connection just got much slower. A fixed-quality file cannot get any lighter. Watch what each player does about it.' },
      { atSec: 70, text: 'The connection recovers. Does everyone get back to where they were?' },
    ],
    durationSec: 100,
  },
]

/** The scenarios of one comparison, in order. */
export const scenariosFor = (compare: Compare): Scenario[] => SCENARIOS.filter((s) => s.compare === compare)

export const scenarioById = (id: string): Scenario | undefined => SCENARIOS.find((s) => s.id === id)

/** The caption in force `elapsedSec` into a scenario: the last one that has started; none before the first. */
export function captionAt(scenario: Scenario, elapsedSec: number): Caption | null {
  return scenario.captions.findLast((c) => c.atSec <= elapsedSec) ?? null
}
