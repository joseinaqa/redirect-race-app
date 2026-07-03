import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import z from 'zod'

export const Route = createFileRoute('/_user')({
  component: RouteComponent,
  ssr: false,
  validateSearch: z.object({
    searchParam: z.boolean().optional().catch(undefined),
  }),
  beforeLoad: async ({ search }) => {
    console.log('/_user', 'beforeLoad', search.searchParam)

    if (search.searchParam) {
      await new Promise((resolve) => setTimeout(() => resolve(undefined), 255))
    }

    if (search.searchParam) {
      console.log('/_user', 'beforeLoad', 'will redirect')
      redirect({
        to: '.',
        replace: true,
        throw: true,
        search: (prev) => ({
          ...prev,
          searchParam: undefined,
        }),
      })
    }
    return
  },
})

function RouteComponent() {
  return <Outlet />
}
