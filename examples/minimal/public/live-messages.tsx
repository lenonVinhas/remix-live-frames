import { clientEntry, on } from 'remix/component'
import type { Handle } from 'remix/component'

import {
  LiveFrameProvider,
  createLiveFrameClient,
  liveFrame,
} from '../../../src/client/index.ts'
import { routes } from '../routes.ts'

export const LiveMessageForm = clientEntry(
  import.meta.url,
  function LiveMessageForm(handle: Handle<{ maxLength: number }>) {
    return () => (
      <form
        method="post"
        action={routes.publishMessage.href()}
        mix={on('submit', async (event, signal) => {
          event.preventDefault()
          let form = event.currentTarget
          let body = new FormData(form)
          let response = await fetch(routes.publishMessage.href(), {
            method: 'POST',
            body,
            signal,
          })
          if (response.ok && !signal.aborted) {
            form.reset()
          }
        })}
      >
        <label for="message-input">Message</label>
        <input
          id="message-input"
          name="message"
          type="text"
          required
          maxLength={handle.props.maxLength}
        />
        <button type="submit">Send</button>
      </form>
    )
  },
)

export const LiveMessageList = clientEntry(
  import.meta.url,
  function LiveMessageList(handle: Handle<{ initialMessages: string[] }>) {
    let client = createLiveFrameClient({
      endpointUrl: routes.liveStream.href(),
    })

    handle.signal.addEventListener('abort', () => client.close(), { once: true })

    return () => (
      <LiveFrameProvider client={client}>
        <ul
          id="messages-list"
          data-live-hydrated="true"
          mix={liveFrame({ topic: 'chat', target: 'messages', targetFrame: 'self' })}
        >
          {handle.props.initialMessages.map((msg, index) => (
            <li key={index}>{msg}</li>
          ))}
        </ul>
      </LiveFrameProvider>
    )
  },
)
