import { createRouter } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen'

export const getRouter = () => {
  const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
    defaultOnCatch: (error, errorInfo) => {
      console.error('[repro] blank-page crash detected')
      console.error(error, errorInfo)
    },
    defaultErrorComponent: ({ error, reset, info }) => {
      return <code>{JSON.stringify({ error, reset, info })}</code>
    },
  })

  return router
}
