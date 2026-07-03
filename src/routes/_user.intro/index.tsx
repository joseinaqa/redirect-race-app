import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/_user/intro/')({
  component: RouteComponent,
  beforeLoad: () => {
    console.log('/_user/intro/step', 'beforeLoad')
  },
})

function RouteComponent() {
  return <div>Hello "/_user/intro"!</div>
}
