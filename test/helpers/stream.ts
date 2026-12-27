/** A reader that leaves out the greeting every broker stream starts with. */
export function afterHello(stream: ReadableStream<Uint8Array>): ReadableStreamDefaultReader<Uint8Array> {
  let reader = stream.getReader()
  return {
    async read(): Promise<ReadableStreamReadResult<Uint8Array>> {
      let result = await reader.read()
      let greeting = result.value && /^(id: .*\n)?event: live-frame:hello\n/.test(new TextDecoder().decode(result.value))
      return greeting ? reader.read() : result
    },
    cancel: () => reader.cancel(),
  } as ReadableStreamDefaultReader<Uint8Array>
}
