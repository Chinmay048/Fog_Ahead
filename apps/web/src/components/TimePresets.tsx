interface Props {
  labels: { now: string; inOneHour: string; tomorrowMorning: string }
  onPreset: (preset: 'now' | 'in-one-hour' | 'tomorrow-6') => void
}

export function TimePresets({ labels, onPreset }: Props) {
  return (
    <div className="time-presets" aria-label="Departure presets">
      <button type="button" onClick={() => onPreset('now')}>{labels.now}</button>
      <button type="button" onClick={() => onPreset('in-one-hour')}>{labels.inOneHour}</button>
      <button type="button" onClick={() => onPreset('tomorrow-6')}>{labels.tomorrowMorning}</button>
    </div>
  )
}
