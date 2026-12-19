export type TimePresetKey = 'tomorrow-630' | 'tomorrow-1000' | 'now'

interface Props {
  labels: { tomorrow630: string; tomorrow1000: string; now: string; presets: string }
  onPreset: (preset: TimePresetKey) => void
}

export function TimePresets({ labels, onPreset }: Props) {
  return (
    <div className="time-presets" role="group" aria-label={labels.presets}>
      <button type="button" onClick={() => onPreset('tomorrow-630')}>{labels.tomorrow630}</button>
      <button type="button" onClick={() => onPreset('tomorrow-1000')}>{labels.tomorrow1000}</button>
      <button type="button" onClick={() => onPreset('now')}>{labels.now}</button>
    </div>
  )
}
