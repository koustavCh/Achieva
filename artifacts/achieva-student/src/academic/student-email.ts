// The roster, consent decisions and delivery all use the same address rules.
export const normalizedEmail = (email: string) => email.trim().toLowerCase()

export function validEmail(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 254) return false
  const [local, domain, extra] = value.split('@')
  if (!local || !domain || extra !== undefined || local.length > 64) return false
  if (!local.split('.').every((part) => /^[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+$/.test(part)))
    return false
  const labels = domain.split('.')
  return (
    labels.length >= 2 &&
    /^[a-zA-Z]{2,63}$/.test(labels.at(-1)!) &&
    labels.every((label) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label))
  )
}

// Remember the exact address consent was given for, even as the user types.
export function hasEmailConsent(agreedAddress: string, current: string) {
  return (
    validEmail(normalizedEmail(current)) &&
    normalizedEmail(agreedAddress) === normalizedEmail(current)
  )
}
