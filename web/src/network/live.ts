import { telemetry } from '../telemetry/store'
import { createNetworkRecorder } from './record'

/** The page's one recorder: the network panel feeds it, and a saved run asks it what was in force. */
export const networkRecorder = createNetworkRecorder(telemetry)
