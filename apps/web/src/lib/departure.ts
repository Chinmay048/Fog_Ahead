export const IST_OFFSET_MS = 330 * 60 * 1000

export function istLocalToUtc(local: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(local)
  if (!match) return null
  const [, y, m, d, h, min] = match
  const year = Number(y)
  const month = Number(m)
  const day = Number(d)
  const hour = Number(h)
  const minute = Number(min)
  const utcMs = Date.UTC(year, month - 1, day, hour, minute) - IST_OFFSET_MS
  const iso = new Date(utcMs).toISOString()
  if (utcToIstLocal(iso) !== local) return null
  return iso.replace('.000Z', 'Z')
}

export function utcToIstLocal(isoUtc: string): string {
  const ist = new Date(new Date(isoUtc).getTime() + IST_OFFSET_MS)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())}T${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}`
}

export function defaultDepartureLocals(now = new Date(), hoursApart = 4): [string, string] {
  const istNow = new Date(now.getTime() + IST_OFFSET_MS)
  istNow.setUTCSeconds(0, 0)
  istNow.setUTCMinutes(Math.ceil(istNow.getUTCMinutes() / 30) * 30)
  const a = istNow.toISOString().slice(0, 16)
  const b = new Date(istNow.getTime() + hoursApart * 3600 * 1000).toISOString().slice(0, 16)
  return [a, b]
}

export function departureValidation(localA: string, localB: string, now = new Date(), maxHorizonH = 72): string | null {
  const utcA = istLocalToUtc(localA)
  const utcB = istLocalToUtc(localB)
  if (!utcA || !utcB) return 'Enter a valid departure date and time.'
  const a = Date.parse(utcA)
  const b = Date.parse(utcB)
  if (a === b) return 'Departure times must be different.'
  const min = now.getTime() - 3600 * 1000
  const max = now.getTime() + maxHorizonH * 3600 * 1000
  if (a < min || b < min) return 'Departure times cannot be more than one hour in the past.'
  if (a > max || b > max) return `Departure times must be within ${maxHorizonH} hours from now.`
  return null
}
