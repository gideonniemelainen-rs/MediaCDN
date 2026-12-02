import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import PlayerPage from './PlayerPage.tsx'
import BenchPage from './BenchPage.tsx'
import UploadPage from './upload/UploadPage.tsx'
import AnalysisPage from './AnalysisPage.tsx'
import TitlesPage from './titles/TitlesPage.tsx'
import SettingsPage from './settings/SettingsPage.tsx'
import WorkflowsPage from './workflows/WorkflowsPage.tsx'
import { RequireAuth } from './auth/RequireAuth.tsx'
import { legacyBenchAddress } from './player/mode.ts'
import { routeFor } from './routes.ts'
import { startSettingsSync } from './settings/store.ts'

// The player works without the pipeline server; uploads and analysis need a session.
const PAGES = {
  player: PlayerPage,
  bench: BenchPage,
  upload: () => (
    <RequireAuth current="upload">
      <UploadPage />
    </RequireAuth>
  ),
  titles: () => (
    <RequireAuth current="titles">
      <TitlesPage />
    </RequireAuth>
  ),
  analysis: () => (
    <RequireAuth current="analysis">
      <AnalysisPage />
    </RequireAuth>
  ),
  workflows: () => (
    <RequireAuth current="workflows">
      <WorkflowsPage />
    </RequireAuth>
  ),
  settings: () => (
    <RequireAuth current="settings">
      <SettingsPage />
    </RequireAuth>
  ),
}
const route = routeFor(window.location.pathname)
// Benchmark used to be a mode of the Player (/?mode=benchmark&compare=…); a saved link to it goes to the lab.
const legacy = route === 'player' ? legacyBenchAddress(window.location.search) : null
if (legacy) window.location.replace(legacy)
// While the browser follows the redirect there is nothing to draw.
const Page = legacy ? () => null : PAGES[route]

// Delivery and player settings come from the pipeline server when it is up, and from the build's defaults when it is not.
startSettingsSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
)
