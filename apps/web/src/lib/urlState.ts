import type { Language } from '../i18n'
import type { AppMode } from '../components/ModeToggle'

export interface AppUrlState {
  demo: boolean
  mode: AppMode
  origin: string
  dest: string
  time: string
  timeB: string
  lang: Language
}

export function parseAppSearch(
  search: string,
  placeIds: string[],
  fallback: Omit<AppUrlState, 'demo'>,
): AppUrlState {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const origin = params.get('origin')
  const dest = params.get('dest')
  const lang = params.get('lang')
  const mode = params.get('mode')
  return {
    demo: params.get('demo') === '1',
    mode: mode === 'compare' ? 'compare' : mode === 'single' ? 'single' : fallback.mode,
    origin: origin && placeIds.includes(origin) ? origin : fallback.origin,
    dest: dest && placeIds.includes(dest) ? dest : fallback.dest,
    time: params.get('time') || fallback.time,
    timeB: params.get('timeB') || fallback.timeB,
    lang: lang === 'hi' || lang === 'en' ? lang : fallback.lang,
  }
}

export function serializeAppSearch(state: AppUrlState): string {
  const params = new URLSearchParams()
  if (state.demo) params.set('demo', '1')
  params.set('mode', state.mode)
  params.set('origin', state.origin)
  params.set('dest', state.dest)
  params.set('time', state.time)
  if (state.mode === 'compare' && state.timeB) params.set('timeB', state.timeB)
  params.set('lang', state.lang)
  const query = params.toString().replaceAll('%3A', ':')
  return query ? `?${query}` : ''
}

export function canShowCompareResults(uiMode: AppMode, resultMode: AppMode | null): boolean {
  return uiMode === 'compare' && resultMode === 'compare'
}

export function visibleDepartures<T>(departures: readonly T[], uiMode: AppMode, resultMode: AppMode | null): T[] {
  if (uiMode !== 'compare' || resultMode !== 'compare') return departures.slice(0, 1)
  return [...departures]
}

export async function shareOrCopy(url: string, title: string, text: string): Promise<'shared' | 'copied'> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error
    }
  }
  await navigator.clipboard.writeText(url)
  return 'copied'
}
