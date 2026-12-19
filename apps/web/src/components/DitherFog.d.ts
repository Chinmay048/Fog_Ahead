import type { ComponentType } from 'react'

export interface DitherFogProps {
  color?: string
  opacity?: number
  cell?: number
  coverage?: number
  animate?: boolean
}

declare const DitherFog: ComponentType<DitherFogProps>
export default DitherFog
