import { useId, type JSX } from 'react'

export interface AppLogoProps {
  size?: number
  /** 'badge' = rounded squircle app icon with warm background; 'mark' = motif on transparent background */
  variant?: 'badge' | 'mark'
  className?: string
}

export function AppLogo({ size = 36, variant = 'badge', className }: AppLogoProps): JSX.Element {
  const uid = 'pd-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const isBadge = variant === 'badge'
  const pad = isBadge ? 0.055 : 0.015
  const s = 512
  const scale = (s * (1 - pad * 2)) / 400
  const offsetX = s * pad + s * 0.008
  const offsetY = s * pad

  const bgId = `${uid}-bg`
  const glowId = `${uid}-glow`
  const rimId = `${uid}-rim`
  const pageId = `${uid}-page`
  const spineId = `${uid}-spine`
  const skyId = `${uid}-sky`
  const haloId = `${uid}-halo`
  const glintGlowId = `${uid}-glint`
  const starId = `${uid}-star`
  const mintHillId = `${uid}-mint`
  const terraHillId = `${uid}-terra`
  const photoClipId = `${uid}-photo`

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      className={className}
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <defs>
        {isBadge && (
          <>
            <linearGradient id={bgId} x1="36" y1="24" x2="476" y2="488" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#f9d6b8" />
              <stop offset="48%" stopColor="#f0b189" />
              <stop offset="100%" stopColor="#e58f6b" />
            </linearGradient>
            <radialGradient id={glowId} cx="148" cy="108" r="310" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#fff7eb" stopOpacity="0.52" />
              <stop offset="55%" stopColor="#fde2c6" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#e58f6b" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={rimId} x1="32" y1="24" x2="480" y2="488" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#fffaf2" stopOpacity="0.7" />
              <stop offset="45%" stopColor="#fff3e4" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#b85635" stopOpacity="0.24" />
            </linearGradient>
          </>
        )}
        <linearGradient id={pageId} x1="60" y1="46" x2="318" y2="362" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffdf9" />
          <stop offset="65%" stopColor="#fffaf2" />
          <stop offset="100%" stopColor="#f8ecdc" />
        </linearGradient>
        <linearGradient id={spineId} x1="58" y1="46" x2="108" y2="362" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#df7e59" />
          <stop offset="55%" stopColor="#d4724e" />
          <stop offset="100%" stopColor="#bf5e3b" />
        </linearGradient>
        <linearGradient id={skyId} x1="222" y1="84" x2="222" y2="220" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffca70" />
          <stop offset="55%" stopColor="#ffe19c" />
          <stop offset="100%" stopColor="#fff3d1" />
        </linearGradient>
        <radialGradient id={haloId} cx="222" cy="133" r="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffdf2" stopOpacity="0.92" />
          <stop offset="42%" stopColor="#ffe58f" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#ffb84d" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={glintGlowId} cx="348" cy="118" r="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff9e3" stopOpacity="0.65" />
          <stop offset="55%" stopColor="#ffe79e" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#ffca63" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={starId} x1="200" y1="92" x2="244" y2="174" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffef7" />
          <stop offset="45%" stopColor="#ffe484" />
          <stop offset="100%" stopColor="#f5a52e" />
        </linearGradient>
        <linearGradient id={mintHillId} x1="185" y1="172" x2="195" y2="226" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a6dccf" />
          <stop offset="100%" stopColor="#74b8a6" />
        </linearGradient>
        <linearGradient id={terraHillId} x1="250" y1="176" x2="250" y2="228" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ee9a74" />
          <stop offset="100%" stopColor="#cf6844" />
        </linearGradient>
        <clipPath id={photoClipId}>
          <rect x="148" y="85" width="148" height="138" rx="14" />
        </clipPath>
      </defs>

      {isBadge && (
        <>
          <rect width="512" height="512" rx="116" fill={`url(#${bgId})`} />
          <rect width="512" height="512" rx="116" fill={`url(#${glowId})`} />
          <rect x="3" y="3" width="506" height="506" rx="113" stroke={`url(#${rimId})`} strokeWidth="6" />
        </>
      )}

      <g transform={`translate(${offsetX} ${offsetY}) scale(${scale})`}>
        {/* Cream journal page tilted -5deg */}
        <g transform="rotate(-5 189 204)">
          <rect x="64" y="56" width="262" height="316" rx="27" fill="#6b2e15" fillOpacity="0.16" />
          <rect x="61" y="51" width="262" height="316" rx="26" fill="#6b2e15" fillOpacity="0.1" />
          <rect x="63" y="50" width="262" height="316" rx="26" fill="#efe0cc" stroke="#dfc9b0" strokeWidth="1.5" />
          <rect x="58" y="46" width="262" height="316" rx="26" fill={`url(#${pageId})`} stroke="#e7d4be" strokeWidth="2" />

          {/* Terracotta spine */}
          <path
            d="M 84 46 H 106 V 362 H 84 A 26 26 0 0 1 58 336 V 72 A 26 26 0 0 1 84 46 Z"
            fill={`url(#${spineId})`}
          />
          <line x1="106" y1="47" x2="106" y2="361" stroke="#b95835" strokeOpacity="0.38" strokeWidth="2.5" />
          <path
            d="M 84 49 A 23 23 0 0 0 61 72 V 336 A 23 23 0 0 0 84 359"
            stroke="#f7b394"
            strokeOpacity="0.35"
            strokeWidth="2"
          />

          {/* Thread-stitching along the spine */}
          <g>
            <circle cx="82" cy="88" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <circle cx="82" cy="120" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <line x1="82" y1="88" x2="82" y2="120" stroke="#fff4e6" strokeWidth="5.5" strokeLinecap="round" />

            <circle cx="82" cy="154" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <circle cx="82" cy="186" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <line x1="82" y1="154" x2="82" y2="186" stroke="#fff4e6" strokeWidth="5.5" strokeLinecap="round" />

            <circle cx="82" cy="220" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <circle cx="82" cy="252" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <line x1="82" y1="220" x2="82" y2="252" stroke="#fff4e6" strokeWidth="5.5" strokeLinecap="round" />

            <circle cx="82" cy="286" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <circle cx="82" cy="318" r="3.8" fill="#9e4324" fillOpacity="0.55" />
            <line x1="82" y1="286" x2="82" y2="318" stroke="#fff4e6" strokeWidth="5.5" strokeLinecap="round" />
          </g>

          {/* Subtle warm journal lines */}
          <g stroke="#e8d6c0" strokeWidth="7" strokeLinecap="round">
            <line x1="130" y1="286" x2="292" y2="286" />
            <line x1="130" y1="313" x2="292" y2="313" />
            <line x1="130" y1="340" x2="232" y2="340" />
          </g>
          <circle cx="250" cy="340" r="4.2" fill="#e58f6b" fillOpacity="0.72" />
        </g>

        {/* Centerpiece: tilted +7deg die-cut instant-photo sticker */}
        <g transform="rotate(7 222 162)">
          <rect x="134" y="75" width="184" height="190" rx="25" fill="#6b2e15" fillOpacity="0.14" />
          <path
            d="M 152 246 Q 230 250 308 238 Q 308 263 284 265 Q 220 266 152 255 Z"
            fill="#5a230e"
            fillOpacity="0.15"
          />
          <rect x="130" y="67" width="184" height="190" rx="24" fill="#ffffff" stroke="#ede0cf" strokeWidth="1.5" />

          <g clipPath={`url(#${photoClipId})`}>
            <rect x="144" y="82" width="156" height="146" fill={`url(#${skyId})`} />
            <circle cx="222" cy="133" r="56" fill={`url(#${haloId})`} />
            <circle cx="222" cy="133" r="25" fill="#fff3bd" fillOpacity="0.55" />

            {/* Diagonal warm light rays */}
            <g stroke="#fff8d9" strokeWidth="4.2" strokeLinecap="round" strokeOpacity="0.85">
              <line x1="203" y1="114" x2="241" y2="152" />
              <line x1="241" y1="114" x2="203" y2="152" />
            </g>

            {/* Layered sage-mint & terracotta hills */}
            <path d="M 142 196 Q 188 166 248 202 L 302 214 V 230 H 142 Z" fill={`url(#${mintHillId})`} />
            <path
              d="M 144 196 Q 188 166 248 202"
              stroke="#d9f5ec"
              strokeOpacity="0.6"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path
              d="M 142 216 Q 196 208 232 190 Q 268 172 302 192 V 230 H 142 Z"
              fill={`url(#${terraHillId})`}
            />
            <path
              d="M 192 210 Q 214 199 232 190 Q 268 172 300 191"
              stroke="#ffe1a6"
              strokeOpacity="0.65"
              strokeWidth="2.5"
              strokeLinecap="round"
            />

            {/* Golden 4-point sun-star ("拾光") */}
            <path
              d="M 222 92 Q 231 124 263 133 Q 231 142 222 174 Q 213 142 181 133 Q 213 124 222 92 Z"
              fill={`url(#${starId})`}
              stroke="#f09b24"
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
            <path
              d="M 222 112 Q 226.5 128.5 243 133 Q 226.5 137.5 222 154 Q 217.5 137.5 201 133 Q 217.5 128.5 222 112 Z"
              fill="#ffffff"
              fillOpacity="0.95"
            />
          </g>

          <rect x="148" y="85" width="148" height="138" rx="14" stroke="#e6d2bc" strokeOpacity="0.55" strokeWidth="1.5" />
          <line x1="200" y1="241" x2="234" y2="241" stroke="#ead6c0" strokeWidth="5" strokeLinecap="round" />
          <circle cx="246" cy="241" r="2.8" fill="#e58f6b" fillOpacity="0.8" />
        </g>

        {/* Top-right translucent sage-mint washi tape strip */}
        <g transform="translate(290 68) rotate(26)">
          <path
            d="M -46 -11.5 L 46 -11.5 L 43 -4.5 L 48 2.5 L 43 9.5 L 46 16.5 L -46 16.5 L -43 9.5 L -48 2.5 L -43 -4.5 Z"
            fill="#5c3828"
            fillOpacity="0.12"
          />
          <path
            d="M -46 -14 L 46 -14 L 43 -7 L 48 0 L 43 7 L 46 14 L -46 14 L -43 7 L -48 0 L -43 -7 Z"
            fill="#9fd3c7"
            fillOpacity="0.88"
            stroke="#7abbb0"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <line x1="-34" y1="-6" x2="34" y2="-6" stroke="#ffffff" strokeOpacity="0.38" strokeWidth="2.5" strokeLinecap="round" />
        </g>

        {/* Delicate golden sparkle glint */}
        <g>
          <circle cx="348" cy="118" r="24" fill={`url(#${glintGlowId})`} />
          <path
            d="M 348 101 Q 351 115 363 118 Q 351 121 348 135 Q 345 121 333 118 Q 345 115 348 101 Z"
            fill="#fff6d6"
            stroke="#f2ab3c"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <circle cx="362" cy="97" r="3.8" fill="#ffe8a3" stroke="#f2ab3c" strokeWidth="1.2" />
        </g>
      </g>
    </svg>
  )
}
