export function largestRemainderRound(values: number[], totalUnits: number): number[] {
  if (values.length === 0) return []
  const sum = values.reduce((acc, value) => acc + value, 0)
  if (sum <= 0) return values.map(() => 0)
  const exact = values.map((value) => value * totalUnits / sum)
  const rounded = exact.map(Math.floor)
  const remaining = totalUnits - rounded.reduce((acc, value) => acc + value, 0)
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index)
  for (let i = 0; i < remaining; i += 1) rounded[order[i % order.length].index] += 1
  return rounded
}

export function roundBandKilometres(valuesMetres: number[]): number[] {
  const totalMetres = valuesMetres.reduce((acc, value) => acc + value, 0)
  const targetTenths = Math.round(totalMetres / 100)
  const tenths = largestRemainderRound(valuesMetres, targetTenths)
  return tenths
}

export function roundPercentages(valuesMetres: number[]): number[] {
  return largestRemainderRound(valuesMetres, 100)
}
