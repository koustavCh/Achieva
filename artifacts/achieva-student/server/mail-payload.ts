// Commit to the exact JSON bytes before any attempt. Provider keys are safe to
// reuse only with the same envelope, headers and content as the first request.
export async function payloadDigest(body: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
