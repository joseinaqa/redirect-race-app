import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/_user/_dashboard/home')({
  component: RouteComponent,
})

function RouteComponent() {
  return <div>Hello "/_user/_dashboard/home"!</div>
}
