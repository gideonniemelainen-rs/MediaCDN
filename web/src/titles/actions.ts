// What the Title actions ask the existing workflows to do, with parameters filled in from the Title and from Settings. Pure.
import { DELIVERY, DELIVERIES, type Delivery } from '@shared/deliveries.ts'

/** What the page knows about one Delivery as far as this Title is concerned. */
export interface DeliveryOffer {
  delivery: Delivery
  enabled: boolean
  /** Its configured base URL, if any. */
  base: string | undefined
  /** Whether its title index lists this Title. */
  offers: boolean
}

export interface BenchTargets {
  /** `name=base URL` for each Delivery that serves the Title, as the benchmark workflow takes them. */
  targets: string[]
  /** The Deliveries left out, with why, in picker order. */
  skipped: { delivery: Delivery; reason: string }[]
}

/**
 * The targets of a benchmark of one Title: the Deliveries that are on in Settings, have a base URL, and list the Title in their
 * index. Only Deliveries with an index can be (the others have no Title path), and each target's base includes the path prefix
 * its titles live under, so `<target>/<title>/master.m3u8` is where the Title is.
 */
export function benchTargets(offers: readonly DeliveryOffer[]): BenchTargets {
  const targets: string[] = []
  const skipped: BenchTargets['skipped'] = []
  for (const delivery of DELIVERIES) {
    const prefix = DELIVERY[delivery].indexPrefix
    if (prefix === null) continue
    const o = offers.find((x) => x.delivery === delivery)
    const label = DELIVERY[delivery].label
    if (!o || !o.enabled) skipped.push({ delivery, reason: `${label} is off in Settings` })
    else if (!o.base) skipped.push({ delivery, reason: `${label} has no base URL in Settings` })
    else if (!o.offers) skipped.push({ delivery, reason: `${label} does not list this Title` })
    else targets.push(`${delivery}=${o.base.replace(/\/+$/, '')}${prefix}`)
  }
  return { targets, skipped }
}

/** Why Publish to S3 is not offered, or null when it is. Only the local files can be published. */
export const publishProblem = (localPresent: boolean): string | null => (localPresent ? null : 'There are no local files to publish.')

/** Why Benchmark is not offered, or null when it is. The benchmark reads the Title's playlists from the local origin folder. */
export function benchProblem(localPresent: boolean, t: BenchTargets): string | null {
  if (!localPresent) return 'The benchmark reads the Title from the local origin folder, and there are no local files.'
  return t.targets.length === 0 ? 'No Delivery serves this Title yet.' : null
}
