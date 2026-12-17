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
