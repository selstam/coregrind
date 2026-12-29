import { createLucideIcon } from 'lucide-react'

/**
 * Cycling icons that Lucide has no good match for. They use Lucide's 24-unit grid, so `Icon` gives them the same
 * line weight and sizes.
 */
export const CadenceIcon = createLucideIcon('cadence', [
  [
    'path',
    {
      d: 'M4 10a8 8 0 0 1 13-4l3 3m0-5v5h-5m5 5a8 8 0 0 1-13 4l-3-3m0 5v-5h5',
      key: 'cadence',
    },
  ],
])

export const TrainerIcon = createLucideIcon('trainer', [
  [
    'path',
    {
      d: 'M3 20h18m-5-3 2 3M6 17l-2 3m4-8L6 4m-2 0h5m5 8 4-7h4m-9 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm-3 0h3l2 2',
      key: 'trainer',
    },
  ],
])
