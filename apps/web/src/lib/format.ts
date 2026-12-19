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

const HI_MONTHS = [
  'जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
  'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर',
]

function hiDayPeriod(hour24: number): string {
  if (hour24 >= 4 && hour24 < 12) return 'सुबह'
  if (hour24 >= 12 && hour24 < 16) return 'दोपहर'
  if (hour24 >= 16 && hour24 < 20) return 'शाम'
  return 'रात'
}

export function formatIst(isoUtc: string, language: 'en' | 'hi' = 'en'): string {
  const date = new Date(isoUtc)
  if (Number.isNaN(date.getTime())) return language === 'hi' ? 'जानकारी उपलब्ध नहीं' : 'Unknown'

  if (language === 'hi') {
    const ist = new Date(date.getTime() + IST_OFFSET_MS)
    const day = ist.getUTCDate()
    const month = HI_MONTHS[ist.getUTCMonth()]
    const hour24 = ist.getUTCHours()
    const minute = pad2(ist.getUTCMinutes())
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12
    return `${day} ${month}, ${hiDayPeriod(hour24)} ${hour12}:${minute} बजे`
  }

  const formatted = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date).replace(' at ', ', ')
  return `${formatted} IST`
}
