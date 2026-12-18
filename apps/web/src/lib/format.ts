const IST_OFFSET_MS = 330 * 60_000

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function defaultIstDepartures(nowMs = Date.now()): [string, string] {
  const minIstMs = nowMs + 2 * 3_600_000 + IST_OFFSET_MS
  const minIst = new Date(minIstMs)
  let depAIstMs = Date.UTC(minIst.getUTCFullYear(), minIst.getUTCMonth(), minIst.getUTCDate(), 6, 30, 0)
  if (depAIstMs < minIstMs) {
    depAIstMs += 24 * 3_600_000
  }
  const depAUtcMs = depAIstMs - IST_OFFSET_MS
  const depBUtcMs = depAUtcMs + 210 * 60_000
  return [
    new Date(depAUtcMs).toISOString().replace('.000Z', 'Z'),
    new Date(depBUtcMs).toISOString().replace('.000Z', 'Z'),
  ]
}

export function utcIsoToIstInput(isoUtc: string): string {
  const ms = Date.parse(isoUtc)
  if (Number.isNaN(ms)) return ''
  const ist = new Date(ms + IST_OFFSET_MS)
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}T${pad2(ist.getUTCHours())}:${pad2(ist.getUTCMinutes())}`
}

export function istInputToUtcIso(istInput: string): string {
  const ms = Date.parse(`${istInput}:00+05:30`)
  if (Number.isNaN(ms)) return ''
  return new Date(ms).toISOString().replace('.000Z', 'Z')
}

export function formatIst(isoUtc: string, language: 'en' | 'hi' = 'en'): string {
  const date = new Date(isoUtc)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  const formatted = new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date).replace(' at ', ', ')
  if (language === 'hi') {
    return `${formatted.replace(/\bam\b/i, 'पूर्वाह्न').replace(/\bpm\b/i, 'अपराह्न')} IST`
  }
  return `${formatted} IST`
}
