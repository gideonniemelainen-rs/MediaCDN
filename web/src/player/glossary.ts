// The words the overlay uses, each said once in plain terms with a comparison. Shown as tooltips and in the explainer.
export interface Term {
  id: 'quality' | 'buffer' | 'frozen' | 'adaptive' | 'protocol' | 'loss' | 'roundtrip'
  term: string
  meaning: string
}

export const GLOSSARY: readonly Term[] = [
  { id: 'quality', term: 'Quality', meaning: 'How sharp the picture is, as its height in pixels. 1080p is sharper than 360p, and needs about ten times the data.' },
  { id: 'buffer', term: 'Stored ahead', meaning: 'Video the player has already downloaded but not yet shown, like a tank of water in front of a tap. When it runs dry the picture freezes.' },
  { id: 'frozen', term: 'Frozen', meaning: 'The player ran out of stored video and stopped to wait for more, the spinning wheel.' },
  { id: 'adaptive', term: 'Adaptive', meaning: 'The player watches how fast video is arriving and switches between sharper and softer versions, so a slow connection gives a softer picture instead of a frozen one.' },
  { id: 'protocol', term: 'Connection type', meaning: 'The rules the browser and the server use to move data (HTTP/1.1, HTTP/2, HTTP/3). Newer ones cope better when the network loses data.' },
  { id: 'loss', term: 'Packet loss', meaning: 'Some of the small pieces data travels in never arrive and have to be sent again, like letters lost in the post.' },
  { id: 'roundtrip', term: 'Round trip', meaning: 'How long a message takes to get to the server and back. Every request pays it, so a long round trip slows everything down even when the connection is fast.' },
]

export const termById = (id: Term['id']): Term => GLOSSARY.find((t) => t.id === id)!
