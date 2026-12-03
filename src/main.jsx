import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n/index.js'
import App from './App.jsx'
import ThemeProvider from './context/ThemeProvider.jsx'
import { migrateLegacyStorage } from './utils/storage.js'
import { ensureRemoteConfigLoaded } from './services/accessService.js'
import { syncExternalTime } from './services/timeService.js'

migrateLegacyStorage()

// Eagerly sync external time and load access config from Firestore so they are
// ready before the user submits a PIN. Never relies on the browser clock.
syncExternalTime()
ensureRemoteConfigLoaded()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
)
