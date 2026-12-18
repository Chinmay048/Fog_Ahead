import type { Language } from '../i18n'

export type AppMode = 'single' | 'compare'

interface Props {
  mode: AppMode
  language: Language
  onChange: (mode: AppMode) => void
  labels: { singleMode: string; compareMode: string }
}

export function ModeToggle({ mode, language, onChange, labels }: Props) {
  return (
    <div className="mode-toggle" role="tablist" aria-label={language === 'hi' ? 'विश्लेषण मोड' : 'Analysis mode'}>
      <button type="button" role="tab" aria-selected={mode === 'single'} className={mode === 'single' ? 'active' : ''} onClick={() => onChange('single')}>{labels.singleMode}</button>
      <button type="button" role="tab" aria-selected={mode === 'compare'} className={mode === 'compare' ? 'active' : ''} onClick={() => onChange('compare')}>{labels.compareMode}</button>
    </div>
  )
}
