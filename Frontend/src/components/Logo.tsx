import { useId } from 'react'

const GOTA =
  'M47.46 12.63 Q50 8.00 52.54 12.63 L72.79 49.48 A26 26 0 1 1 27.21 49.48 Z'

export function Logo({
  size = 32,
  onDark = false,
  className,
}: {
  size?: number
  onDark?: boolean
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const l = `${uid}l`
  const r = `${uid}r`
  const m = `${uid}m`
  const px = Math.max(24, size)
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      width={px}
      height={px}
      className={className}
      role="img"
      aria-label="Agua en tu Casa"
    >
      <defs>
        <clipPath id={l}>
          <path d={GOTA} transform="translate(-6 0) rotate(-8 50 62)" />
        </clipPath>
        <clipPath id={r}>
          <path d={GOTA} transform="translate(6 0) rotate(8 50 62)" />
        </clipPath>
        <mask id={m} maskUnits="userSpaceOnUse" x="-50" y="-50" width="200" height="200">
          <rect x="-50" y="-50" width="200" height="200" fill="#fff" />
          <g>
            <g clipPath={`url(#${l})`}>
              <path d={GOTA} transform="translate(6 0) rotate(8 50 62)" fill="none" stroke="#000" strokeWidth="5" />
            </g>
            <g clipPath={`url(#${r})`}>
              <path d={GOTA} transform="translate(-6 0) rotate(-8 50 62)" fill="none" stroke="#000" strokeWidth="5" />
            </g>
          </g>
        </mask>
      </defs>
      <g mask={`url(#${m})`}>
        <g fill={onDark ? '#FFFFFF' : '#0B2545'}>
          <path d={GOTA} transform="translate(-6 0) rotate(-8 50 62)" />
        </g>
        <g fill="#0A7C7A">
          <path d={GOTA} transform="translate(6 0) rotate(8 50 62)" />
        </g>
        <g clipPath={`url(#${l})`} fill="#2BB5AC">
          <path d={GOTA} transform="translate(6 0) rotate(8 50 62)" />
        </g>
      </g>
    </svg>
  )
}
