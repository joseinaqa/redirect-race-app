import { StartClient } from '@tanstack/react-start/client'
import { StrictMode } from 'react'
import { hydrateRoot } from 'react-dom/client'

hydrateRoot(
  document,
  <StrictMode>
    <StartClient />
  </StrictMode>,
  {
    onUncaughtError: (error, errorInfo) => {
      // this catches if the catch boundary does not catch the nullish error
      console.error('[repro] blank-page crash detected')
      console.error({ error, errorInfo })
    },
  },
)
