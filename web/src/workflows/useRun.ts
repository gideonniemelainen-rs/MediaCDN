import { useSnapshot } from '../upload/hooks'
import { watchRun } from './api'

/** The live snapshot of one workflow run, plus whether its event stream is connected. */
export function useRun(id: string | null) {
  const { snapshot, live } = useSnapshot(id, watchRun)
  return { run: snapshot, live }
}
