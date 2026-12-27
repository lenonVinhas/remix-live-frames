/** An `EventSource` stand-in that records the URL and lets a test emit events. */
export class FakeEventSource extends EventTarget {
  readyState = 0
  closed = false

  constructor(readonly url: string) {
    super()
  }

  emit(type: string, data = '', lastEventId = ''): void {
    if (type === 'open') this.readyState = 1
    let event = new Event(type) as Event & { data: string; lastEventId: string }
    event.data = data
    event.lastEventId = lastEventId
    this.dispatchEvent(event)
  }

  close(): void {
    this.closed = true
    this.readyState = 2
  }
}

export function fakeEventSources() {
  let sources: FakeEventSource[] = []
  return {
    sources,
    factory(url: string) {
      let source = new FakeEventSource(url)
      sources.push(source)
      return source as unknown as EventSource
    },
  }
}
