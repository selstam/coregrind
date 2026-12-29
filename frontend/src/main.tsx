import React from 'react'
import './app/theme/bootstrap'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from 'react-router-dom'
import { router } from './app/router'
import './styles/tokens.css'
import './styles/global.css'
import './styles/buttons.css'
import './styles/fields.css'
import './styles/icons.css'
import './styles/account.css'
import './styles/profile.css'
import './styles/workouts.css'
import './styles/training.css'
import { SessionProvider } from './features/account/SessionProvider'
import { InstanceTitle } from './components/InstanceTitle'
import { InstanceNameClient } from './features/account/instanceName'
import { installStaleBuildReload } from './app/staleBuildReload'

installStaleBuildReload()

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 30_000 } },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <InstanceNameClient value={queryClient}>
        <InstanceTitle />
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </InstanceNameClient>
    </QueryClientProvider>
  </React.StrictMode>,
)
