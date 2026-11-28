import type { JSX } from 'react'
import logoBadgeUrl from '../assets/logo-badge.webp'
import logoMarkUrl from '../assets/logo-mark.webp'

export interface AppLogoProps {
  size?: number
  /** 'badge' = rounded squircle app icon on warm butter-ivory paper; 'mark' = cutout flower motif on transparent background */
  variant?: 'badge' | 'mark'
  className?: string
}

export function AppLogo({ size = 36, variant = 'badge', className }: AppLogoProps): JSX.Element {
  const src = variant === 'mark' ? logoMarkUrl : logoBadgeUrl

  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
      draggable={false}
      decoding="async"
      style={{
        display: 'block',
        flexShrink: 0,
        width: size,
        height: size,
        objectFit: 'contain',
      }}
    />
  )
}
