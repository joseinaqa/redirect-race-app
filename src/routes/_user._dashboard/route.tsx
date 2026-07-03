import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_user/_dashboard')({
  component: RouteComponent,
  ssr: false,
  beforeLoad: async ({}) => {
    console.log('/_user/_dashboard', 'beforeLoad')

    const intro = await new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(true), 800),
    )

    if (intro) {
      console.log('/_user/_dashboard', 'beforeLoad', 'will redirect')
      redirect({
        to: '/intro',
        throw: true,
      })
      return
    }
  },
})

function RouteComponent() {
  return <Outlet />
}
