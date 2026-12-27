// A component in a module of its own, which no page loads until the server sends it.
import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

export const Late = clientEntry(import.meta.url, function Late(handle: Handle<{ label: string }>) {
  let clicks = 0
  return () => (
    <button
      id="late"
      type="button"
      mix={on('click', () => {
        clicks++
        handle.update()
      })}
    >
      {handle.props.label}:{clicks}
    </button>
  )
})
