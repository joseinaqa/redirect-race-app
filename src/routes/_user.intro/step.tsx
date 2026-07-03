import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/_user/intro/step')({
  component: RouteComponent,
  beforeLoad: () => {
    console.log('/_user/intro/step', 'beforeLoad')
  },
})

function RouteComponent() {
  console.log('/_user/intro/step', 'RouteComponent')
  return <div>Hello "/_user/intro/step"!</div>
}
