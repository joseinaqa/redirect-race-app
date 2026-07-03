import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_user/intro')({
  component: RouteComponent,
  ssr: false,
  beforeLoad: async ({ location: { pathname } }) => {
    console.log('/_user/intro', 'beforeLoad', pathname)
    if (pathname !== '/intro/step') {
      console.log('/_user/intro', 'beforeLoad', 'will redirect')
      redirect({
        to: '/intro/step',
        throw: true,
        replace: true,
      })
      return
    }
  },
})

function RouteComponent() {
  console.log('/_user/intro', 'RouteComponent')
  return <Outlet />
}
