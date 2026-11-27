// 手账暖色双色调矢量图标系统：界面图标、天气印章、心情贴纸、物品分类图标、扫描取景框
import type { JSX } from 'react'
import type { Category, Thing } from '../ai/taxonomy'

export type IconName =
  | 'journal'
  | 'stickers'
  | 'camera'
  | 'camera-illust'
  | 'me'
  | 'album'
  | 'flame'
  | 'close'
  | 'chevron-left'
  | 'chevron-right'
  | 'undo'
  | 'redo'
  | 'flip-h'
  | 'pen'
  | 'pin'
  | 'sparkles'
  | 'share'
  | 'edit'
  | 'search'
  | 'layer-up'
  | 'layer-down'
  | 'copy'
  | 'trash'
  | 'check'
  | 'check-circle'
  | 'text'
  | 'paper'
  | 'mood'
  | 'scissors'
  | 'scissors-illust'
  | 'thought'
  | 'dizzy'
  | 'dice'
  | 'resize-handle'
  | 'smartphone'
  | 'archive'
  | 'shield'
  | 'download'
  | 'upload'

export interface IconProps {
  name: IconName
  size?: number
  active?: boolean
  className?: string
}

// 拾光手账色板
const C = {
  ink: '#4a382c',
  terracotta: '#e58f6b',
  amber: '#f5b855',
  gold: '#ffd88a',
  coral: '#f6b8ae',
  mint: '#8ecfc0',
  sky: '#8fbce6',
  lavender: '#c3aee8',
  cream: '#fffaf2',
  blush: '#ffe5d4',
  honey: '#ffe8ad',
} as const

export function Icon({ name, size = 20, active = false, className }: IconProps): JSX.Element {
  const fillAlpha = active ? 0.26 : 0.14
  const sw = 1.85

  switch (name) {
    case 'journal':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="5"
            y="3.5"
            width="14.5"
            height="17"
            rx="2.6"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M8.5 3.5V20.5"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
          <path
            d="M14 3.5V9.2L15.6 7.9L17.2 9.2V3.5"
            fill="currentColor"
            fillOpacity={active ? 0.42 : 0.22}
            stroke="currentColor"
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M11.5 13H16.5M11.5 16.2H15" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
        </svg>
      )

    case 'stickers':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 3.4L14.45 8.45L20 9.22L15.96 13.12L16.94 18.64L12 16L7.06 18.64L8.04 13.12L4 9.22L9.55 8.45L12 3.4Z"
            fill="currentColor"
            fillOpacity={active ? 0.3 : 0.15}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M18.8 3.6V6.4M17.4 5H20.2"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
          />
        </svg>
      )

    case 'camera':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M4 8.6C4 7.38 4.98 6.4 6.2 6.4H7.7L9.1 4.4C9.42 3.95 9.94 3.68 10.5 3.68H13.5C14.06 3.68 14.58 3.95 14.9 4.4L16.3 6.4H17.8C19.02 6.4 20 7.38 20 8.6V17.3C20 18.52 19.02 19.5 17.8 19.5H6.2C4.98 19.5 4 18.52 4 17.3V8.6Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <circle
            cx="12"
            cy="12.8"
            r="3.6"
            fill="currentColor"
            fillOpacity={active ? 0.24 : 0.12}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <circle cx="16.9" cy="9.4" r="0.95" fill="currentColor" />
        </svg>
      )

    case 'camera-illust':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="5.6" y="4.2" width="3.4" height="2.2" rx="0.9" fill={C.terracotta} stroke={C.ink} strokeWidth={1.5} />
          <path
            d="M3.2 8.5C3.2 7.12 4.32 6 5.7 6H8.3L9.6 4.3C9.95 3.85 10.48 3.6 11.05 3.6H14.2C14.77 3.6 15.3 3.85 15.65 4.3L16.9 6H18.3C19.68 6 20.8 7.12 20.8 8.5V17.4C20.8 18.78 19.68 19.9 18.3 19.9H5.7C4.32 19.9 3.2 18.78 3.2 17.4V8.5Z"
            fill={C.cream}
            stroke={C.ink}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <path d="M3.8 10.2H20.2V14.2H3.8V10.2Z" fill={C.blush} />
          <path d="M3.4 10.2H20.6" stroke={C.ink} strokeWidth={1.35} strokeOpacity={0.35} />
          <circle cx="12.3" cy="13.1" r="4.4" fill={C.mint} stroke={C.ink} strokeWidth={1.65} />
          <circle cx="12.3" cy="13.1" r="2.4" fill={C.ink} />
          <circle cx="11.3" cy="12.1" r="0.85" fill="#ffffff" />
          <circle cx="17.6" cy="8.4" r="1.05" fill={C.terracotta} />
          <path
            d="M19.6 2.3L20.15 3.65L21.5 4.2L20.15 4.75L19.6 6.1L19.05 4.75L17.7 4.2L19.05 3.65L19.6 2.3Z"
            fill={C.amber}
          />
        </svg>
      )

    case 'me':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle
            cx="12"
            cy="8.6"
            r="4"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path
            d="M5.2 19.4C5.9 15.95 8.65 14 12 14C15.35 14 18.1 15.95 18.8 19.4"
            fill="currentColor"
            fillOpacity={active ? 0.22 : 0.1}
          />
          <path
            d="M5.2 19.4C5.9 15.95 8.65 14 12 14C15.35 14 18.1 15.95 18.8 19.4"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <path
            d="M10.5 9.3C10.95 9.85 11.45 10.1 12 10.1C12.55 10.1 13.05 9.85 13.5 9.3"
            stroke="currentColor"
            strokeWidth={1.45}
            strokeLinecap="round"
          />
        </svg>
      )

    case 'album':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="3.8"
            y="4.5"
            width="16.4"
            height="15"
            rx="2.8"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <circle cx="9" cy="9.4" r="1.6" fill="currentColor" fillOpacity={0.35} stroke="currentColor" strokeWidth={1.5} />
          <path
            d="M4.5 16.8L9.2 12.6C9.75 12.1 10.58 12.12 11.1 12.64L13.3 14.8L15.4 13.1C15.95 12.65 16.75 12.7 17.24 13.22L19.6 15.8"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'flame':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12.4 2.8C12.7 6.1 10.1 7.9 9.8 10.4C9.65 11.55 10.35 12.4 11.2 12.5C11.9 11.55 12.2 10.3 12.1 9.2C14.8 10.5 16.4 12.9 16.1 15.7C15.8 18.65 13.45 20.8 10.5 20.8C7.4 20.8 5.1 18.35 5.3 15.1C5.5 11.6 8.3 8.8 12.4 2.8Z"
            fill={C.terracotta}
            stroke={C.ink}
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            transform="translate(1.2 0)"
          />
          <path
            d="M11.9 13.2C13.2 14.2 13.8 15.5 13.55 16.95C13.35 18.2 12.3 19.1 11.05 19.1C9.75 19.1 8.8 18.1 8.9 16.75C9 15.3 10.2 14.2 11.9 13.2Z"
            fill={C.gold}
            transform="translate(0.8 0)"
          />
        </svg>
      )

    case 'close':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M6.8 6.8L17.2 17.2M17.2 6.8L6.8 17.2" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
        </svg>
      )

    case 'chevron-left':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M14.5 5.8L8.3 12L14.5 18.2"
            stroke="currentColor"
            strokeWidth={2.05}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'chevron-right':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M9.5 5.8L15.7 12L9.5 18.2"
            stroke="currentColor"
            strokeWidth={2.05}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'undo':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.5 5.5L4.5 9.3L8.5 13.1"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M5.2 9.3H13.6C16.86 9.3 19.5 11.85 19.5 15C19.5 17.6 17.7 19.2 14.8 19.5"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
        </svg>
      )

    case 'redo':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M15.5 5.5L19.5 9.3L15.5 13.1"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M18.8 9.3H10.4C7.14 9.3 4.5 11.85 4.5 15C4.5 17.6 6.3 19.2 9.2 19.5"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
        </svg>
      )

    case 'flip-h':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 4.2V19.8"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeDasharray="2 2.4"
          />
          <path
            d="M9.2 6.8L4.2 17.2H9.2V6.8Z"
            fill="currentColor"
            fillOpacity={active ? 0.32 : 0.18}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M14.8 6.8L19.8 17.2H14.8V6.8Z"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'pen':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M15.8 4.2L19.8 8.2L10.3 17.7L5.1 19L6.4 13.8L15.8 4.2Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M13.6 6.4L17.6 10.4" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
          <path
            d="M5.2 19C7.6 20 10.2 18.6 12.6 19.4C14.8 20.1 17.2 19.6 19.2 18.6"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </svg>
      )

    case 'pin':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M14.8 4.4L19.6 9.2L17.4 11.4L15.4 11L12.6 13.8L13.2 16.4L11.8 17.8L6.2 12.2L7.6 10.8L10.2 11.4L13 8.6L12.6 6.6L14.8 4.4Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M9 15L4.6 19.4" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
        </svg>
      )

    case 'sparkles':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M11 3.8L12.6 8.4L17.2 10L12.6 11.6L11 16.2L9.4 11.6L4.8 10L9.4 8.4L11 3.8Z"
            fill="currentColor"
            fillOpacity={active ? 0.32 : 0.18}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M18.2 13.6L19 15.8L21.2 16.6L19 17.4L18.2 19.6L17.4 17.4L15.2 16.6L17.4 15.8L18.2 13.6Z"
            fill="currentColor"
            fillOpacity={active ? 0.3 : 0.16}
            stroke="currentColor"
            strokeWidth={1.45}
            strokeLinejoin="round"
          />
          <path d="M18.4 4.4V7.2M17 5.8H19.8" stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" />
        </svg>
      )

    case 'share':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.6 9.8H6.8C5.7 9.8 4.8 10.7 4.8 11.8V17.6C4.8 18.7 5.7 19.6 6.8 19.6H17.2C18.3 19.6 19.2 18.7 19.2 17.6V11.8C19.2 10.7 18.3 9.8 17.2 9.8H15.4"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 14.2V4.2M12 4.2L8.4 7.8M12 4.2L15.6 7.8"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'edit':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M14.9 4.8L19.2 9.1L9.4 18.9L4.6 19.6L5.3 14.8L14.9 4.8Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M13.1 6.7L17.3 10.9" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
          <path d="M13.5 19.6H19.4" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
        </svg>
      )

    case 'search':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle
            cx="10.8"
            cy="10.8"
            r="6.2"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path d="M8.4 8.7C9.05 8.05 9.9 7.7 10.8 7.7" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
          <path d="M15.4 15.4L19.6 19.6" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
        </svg>
      )

    case 'layer-up':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 10.5L19.2 14.3L12 18.1L4.8 14.3L12 10.5Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M6.4 17.5L12 20.4L17.6 17.5"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 9V3.6M12 3.6L9.2 6.4M12 3.6L14.8 6.4"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'layer-down':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 5.9L19.2 9.7L12 13.5L4.8 9.7L12 5.9Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M6.4 6.5L12 3.6L17.6 6.5"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 15V20.4M12 20.4L9.2 17.6M12 20.4L14.8 17.6"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'copy':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M8.5 8.5V6.2C8.5 5.1 9.4 4.2 10.5 4.2H17.8C18.9 4.2 19.8 5.1 19.8 6.2V13.5C19.8 14.6 18.9 15.5 17.8 15.5H15.5"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <rect
            x="4.2"
            y="8.5"
            width="11.3"
            height="11.3"
            rx="2.4"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path d="M9.85 11.9V16.4M7.6 14.15H12.1" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />
        </svg>
      )

    case 'trash':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M4.6 7H19.4" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
          <path
            d="M9.3 7V5.2C9.3 4.43 9.93 3.8 10.7 3.8H13.3C14.07 3.8 14.7 4.43 14.7 5.2V7"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <path
            d="M6.6 7L7.4 18.2C7.48 19.32 8.42 20.2 9.54 20.2H14.46C15.58 20.2 16.52 19.32 16.6 18.2L17.4 7"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M10.3 10.8V16.4M13.7 10.8V16.4" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" />
        </svg>
      )

    case 'check':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M5.2 12.6L9.8 17.2L18.8 7.4"
            stroke="currentColor"
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'check-circle':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle
            cx="12"
            cy="12"
            r="8.8"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path
            d="M8.3 12.2L10.9 14.8L15.9 9.5"
            stroke="currentColor"
            strokeWidth={1.95}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'text':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="4"
            y="4"
            width="16"
            height="16"
            rx="3.2"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path
            d="M8 8.3H16M8 8.3V9.7M16 8.3V9.7M12 8.3V16.2M10.2 16.2H13.8"
            stroke="currentColor"
            strokeWidth={1.85}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'paper':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M6 3.8H14.2L18.5 8.1V18.4C18.5 19.4 17.7 20.2 16.7 20.2H6C5 20.2 4.2 19.4 4.2 18.4V5.6C4.2 4.6 5 3.8 6 3.8Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M14 3.9V7.5C14 8.05 14.45 8.5 15 8.5H18.4"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M7.8 12.2H15M7.8 15.6H13.2" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" />
        </svg>
      )

    case 'mood':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle
            cx="11.6"
            cy="12.4"
            r="7.8"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path
            d="M8.5 11.1C8.85 10.5 9.65 10.5 10 11.1M13.2 11.1C13.55 10.5 14.35 10.5 14.7 11.1"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
          />
          <path
            d="M8.9 14.2C9.6 15.35 10.55 15.9 11.6 15.9C12.65 15.9 13.6 15.35 14.3 14.2"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
          />
          <path d="M19.3 3.6V6.4M17.9 5H20.7" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" />
        </svg>
      )

    case 'scissors':
      // 刀尖朝上（12 点方向），配合 CaptureSheet 顺时针旋转沿边裁剪动画
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M14.7 14.6L8.2 3.6C7.7 4.7 7.9 6.2 8.7 7.5L13.1 14.8"
            fill={C.cream}
            stroke={C.ink}
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M9.3 14.6L15.8 3.6C16.3 4.7 16.1 6.2 15.3 7.5L10.9 14.8"
            fill={C.cream}
            stroke={C.ink}
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="11.6" r="1.2" fill={C.amber} stroke={C.ink} strokeWidth={1.2} />
          <circle cx="7.6" cy="17.8" r="2.8" fill={C.terracotta} stroke={C.ink} strokeWidth={1.7} />
          <circle cx="7.6" cy="17.8" r="1.15" fill={C.cream} />
          <circle cx="16.4" cy="17.8" r="2.8" fill={C.terracotta} stroke={C.ink} strokeWidth={1.7} />
          <circle cx="16.4" cy="17.8" r="1.15" fill={C.cream} />
        </svg>
      )

    case 'scissors-illust':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M4.2 6.8C7.2 4.3 12.6 4.2 18.8 7.2"
            stroke={C.terracotta}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeDasharray="2.2 2.4"
          />
          <path
            d="M9.8 14.2L18.9 6.6C18.5 8.1 17.5 9.3 16.1 10.4L10.8 15"
            fill={C.mint}
            fillOpacity={0.55}
            stroke={C.ink}
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M10.4 12.3L19.4 16.9C17.9 17.3 16.4 17.1 14.8 16.3L9.5 13.5"
            fill={C.cream}
            stroke={C.ink}
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12.2" cy="13.4" r="1.2" fill={C.amber} stroke={C.ink} strokeWidth={1.2} />
          <circle cx="6.8" cy="11.1" r="2.7" fill={C.terracotta} stroke={C.ink} strokeWidth={1.65} />
          <circle cx="6.8" cy="11.1" r="1.1" fill={C.cream} />
          <circle cx="7.6" cy="17.5" r="2.7" fill={C.terracotta} stroke={C.ink} strokeWidth={1.65} />
          <circle cx="7.6" cy="17.5" r="1.1" fill={C.cream} />
          <path
            d="M19.2 10.4L19.7 11.6L20.9 12.1L19.7 12.6L19.2 13.8L18.7 12.6L17.5 12.1L18.7 11.6L19.2 10.4Z"
            fill={C.amber}
          />
        </svg>
      )

    case 'thought':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M7.6 16.8C5.4 16.8 3.7 15.15 3.7 13.05C3.7 11.35 4.85 9.9 6.45 9.45C6.95 6.8 9.3 4.8 12.15 4.8C15.1 4.8 17.55 6.95 17.9 9.8C19.45 10.25 20.55 11.65 20.55 13.3C20.55 15.25 18.95 16.8 16.95 16.8H7.6Z"
            fill={C.cream}
            stroke={C.ink}
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <circle cx="7.4" cy="19.3" r="1.45" fill={C.cream} stroke={C.ink} strokeWidth={1.5} />
          <circle cx="5" cy="21.2" r="0.9" fill={C.cream} stroke={C.ink} strokeWidth={1.35} />
          <circle cx="9.4" cy="11.8" r="1.15" fill={C.terracotta} />
          <circle cx="12.4" cy="11.8" r="1.15" fill={C.amber} />
          <circle cx="15.4" cy="11.8" r="1.15" fill={C.mint} />
        </svg>
      )

    case 'dizzy':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12.6" r="8.4" fill={C.honey} stroke={C.ink} strokeWidth={1.7} />
          <ellipse cx="7.6" cy="14.2" rx="1.5" ry="0.9" fill={C.coral} />
          <ellipse cx="16.4" cy="14.2" rx="1.5" ry="0.9" fill={C.coral} />
          <path
            d="M7.6 9.8L10.2 12.4M10.2 9.8L7.6 12.4M13.8 9.8L16.4 12.4M16.4 9.8L13.8 12.4"
            stroke={C.ink}
            strokeWidth={1.65}
            strokeLinecap="round"
          />
          <path
            d="M9.2 16.3C10.1 15.3 11 16.9 12 15.9C13 14.9 13.9 16.7 14.8 15.7"
            stroke={C.ink}
            strokeWidth={1.65}
            strokeLinecap="round"
          />
          <path
            d="M18.8 2.3L19.35 3.65L20.7 4.2L19.35 4.75L18.8 6.1L18.25 4.75L16.9 4.2L18.25 3.65L18.8 2.3Z"
            fill={C.terracotta}
          />
        </svg>
      )

    case 'dice':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="4.2"
            y="4.2"
            width="15.6"
            height="15.6"
            rx="3.6"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" />
          <circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" />
          <circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" />
          <circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" />
        </svg>
      )

    case 'resize-handle':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M6.4 6.4L17.6 17.6M6.4 11.6V6.4H11.6M17.6 12.4V17.6H12.4"
            stroke="currentColor"
            strokeWidth={2.1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'smartphone':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="6.4"
            y="3.2"
            width="11.2"
            height="17.6"
            rx="2.6"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path d="M10.4 6H13.6" stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" />
          <circle cx="12" cy="17.7" r="0.95" fill="currentColor" />
        </svg>
      )

    case 'archive':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect
            x="3.6"
            y="4.4"
            width="16.8"
            height="4.2"
            rx="1.4"
            fill="currentColor"
            fillOpacity={active ? 0.28 : 0.16}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path
            d="M5.2 8.6V17.8C5.2 18.9 6.1 19.8 7.2 19.8H16.8C17.9 19.8 18.8 18.9 18.8 17.8V8.6"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M9.8 12.6H14.2" stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" />
        </svg>
      )

    case 'shield':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M12 3.5L18.8 6.2V11.6C18.8 15.85 15.95 19.2 12 20.6C8.05 19.2 5.2 15.85 5.2 11.6V6.2L12 3.5Z"
            fill="currentColor"
            fillOpacity={fillAlpha}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M9.2 12.1L11.1 14L15 9.9"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'download':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M4.8 14.6V17.5C4.8 18.66 5.74 19.6 6.9 19.6H17.1C18.26 19.6 19.2 18.66 19.2 17.5V14.6"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <path
            d="M12 4.4V14.6M12 14.6L8.2 10.8M12 14.6L15.8 10.8"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )

    case 'upload':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path
            d="M4.8 14.6V17.5C4.8 18.66 5.74 19.6 6.9 19.6H17.1C18.26 19.6 19.2 18.66 19.2 17.5V14.6"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <path
            d="M12 14.8V4.6M12 4.6L8.2 8.4M12 4.6L15.8 8.4"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
  }
}

// ---------- 天气与心情贴纸印章（DOM 与 Canvas 2D 导出同源渲染） ----------

export const WEATHER_KEYS = [
  'sunny',
  'partly-cloudy',
  'cloudy',
  'rainy',
  'stormy',
  'snowy',
  'foggy',
  'rainbow',
] as const
export type WeatherKey = (typeof WEATHER_KEYS)[number]

export const WEATHER_LABELS: Record<WeatherKey, string> = {
  sunny: '晴天',
  'partly-cloudy': '多云',
  cloudy: '阴天',
  rainy: '小雨',
  stormy: '雷雨',
  snowy: '下雪',
  foggy: '起雾',
  rainbow: '彩虹',
}

export const MOOD_KEYS = [
  'happy',
  'loved',
  'cool',
  'yummy',
  'sleepy',
  'yawn',
  'sad',
  'angry',
  'sick',
  'mindblown',
] as const
export type MoodKey = (typeof MOOD_KEYS)[number]

export const MOOD_LABELS: Record<MoodKey, string> = {
  happy: '开心',
  loved: '喜欢',
  cool: '得意',
  yummy: '嘴馋',
  sleepy: '困困',
  yawn: '哈欠',
  sad: '难过',
  angry: '生气',
  sick: '生病',
  mindblown: '震撼',
}

const WEATHER_SET = new Set<string>(WEATHER_KEYS)
const MOOD_SET = new Set<string>(MOOD_KEYS)

// 旧版存档及备份里的字符编码映射（纯转义序列，保证源码不含任何绘文字字面量）
const LEGACY_WEATHER: Record<string, WeatherKey> = {
  '\u2600\uFE0F': 'sunny',
  '\u2600': 'sunny',
  '\u{1F31E}': 'sunny',
  '\u26C5': 'partly-cloudy',
  '\u26C5\uFE0F': 'partly-cloudy',
  '\u{1F324}\uFE0F': 'partly-cloudy',
  '\u{1F324}': 'partly-cloudy',
  '\u{1F325}\uFE0F': 'partly-cloudy',
  '\u{1F325}': 'partly-cloudy',
  '\u2601\uFE0F': 'cloudy',
  '\u2601': 'cloudy',
  '\u{1F327}\uFE0F': 'rainy',
  '\u{1F327}': 'rainy',
  '\u{1F326}\uFE0F': 'rainy',
  '\u{1F326}': 'rainy',
  '\u2614\uFE0F': 'rainy',
  '\u2614': 'rainy',
  '\u26C8\uFE0F': 'stormy',
  '\u26C8': 'stormy',
  '\u{1F329}\uFE0F': 'stormy',
  '\u{1F329}': 'stormy',
  '\u26A1': 'stormy',
  '\u2744\uFE0F': 'snowy',
  '\u2744': 'snowy',
  '\u{1F328}\uFE0F': 'snowy',
  '\u{1F328}': 'snowy',
  '\u2603\uFE0F': 'snowy',
  '\u2603': 'snowy',
  '\u{1F32B}\uFE0F': 'foggy',
  '\u{1F32B}': 'foggy',
  '\u{1F301}': 'foggy',
  '\u{1F308}': 'rainbow',
}

const LEGACY_MOOD: Record<string, MoodKey> = {
  '\u{1F60A}': 'happy',
  '\u{1F642}': 'happy',
  '\u{1F604}': 'happy',
  '\u{1F600}': 'happy',
  '\u{1F603}': 'happy',
  '\u263A\uFE0F': 'happy',
  '\u263A': 'happy',
  '\u{1F970}': 'loved',
  '\u{1F60D}': 'loved',
  '\u{1F618}': 'loved',
  '\u2764\uFE0F': 'loved',
  '\u2764': 'loved',
  '\u{1F60E}': 'cool',
  '\u{1F913}': 'cool',
  '\u{1F60F}': 'cool',
  '\u{1F924}': 'yummy',
  '\u{1F60B}': 'yummy',
  '\u{1F61B}': 'yummy',
  '\u{1F634}': 'sleepy',
  '\u{1F62A}': 'sleepy',
  '\u{1F971}': 'yawn',
  '\u{1F62B}': 'yawn',
  '\u{1F622}': 'sad',
  '\u{1F62D}': 'sad',
  '\u{1F61E}': 'sad',
  '\u{1F641}': 'sad',
  '\u{1F97A}': 'sad',
  '\u{1F621}': 'angry',
  '\u{1F620}': 'angry',
  '\u{1F624}': 'angry',
  '\u{1F92C}': 'angry',
  '\u{1F912}': 'sick',
  '\u{1F637}': 'sick',
  '\u{1F922}': 'sick',
  '\u{1F915}': 'sick',
  '\u{1F92F}': 'mindblown',
  '\u{1F632}': 'mindblown',
  '\u{1F62E}': 'mindblown',
  '\u{1F631}': 'mindblown',
}

/** 兼容新键名与旧版存档字符，统一归一化为 WeatherKey */
export function normalizeWeather(value: string | undefined): WeatherKey {
  if (!value) return 'sunny'
  const trimmed = value.trim()
  if (WEATHER_SET.has(trimmed)) return trimmed as WeatherKey
  return LEGACY_WEATHER[trimmed] ?? 'sunny'
}

/** 兼容新键名与旧版存档字符，统一归一化为 MoodKey */
export function normalizeMood(value: string | undefined): MoodKey {
  if (!value) return 'happy'
  const trimmed = value.trim()
  if (MOOD_SET.has(trimmed)) return trimmed as MoodKey
  return LEGACY_MOOD[trimmed] ?? 'happy'
}

type SvgShape =
  | {
      t: 'path'
      d: string
      fill?: string
      fillOpacity?: number
      stroke?: string
      strokeWidth?: number
    }
  | {
      t: 'circle'
      cx: number
      cy: number
      r: number
      fill?: string
      fillOpacity?: number
      stroke?: string
      strokeWidth?: number
    }
  | {
      t: 'ellipse'
      cx: number
      cy: number
      rx: number
      ry: number
      fill?: string
      fillOpacity?: number
      stroke?: string
      strokeWidth?: number
      transform?: string
    }
  | {
      t: 'rect'
      x: number
      y: number
      w: number
      h: number
      rx?: number
      fill?: string
      fillOpacity?: number
      stroke?: string
      strokeWidth?: number
      transform?: string
    }

function renderShapesJsx(shapes: SvgShape[]): JSX.Element[] {
  return shapes.map((s, i) => {
    switch (s.t) {
      case 'path':
        return (
          <path
            key={i}
            d={s.d}
            fill={s.fill ?? 'none'}
            fillOpacity={s.fillOpacity}
            stroke={s.stroke}
            strokeWidth={s.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )
      case 'circle':
        return (
          <circle
            key={i}
            cx={s.cx}
            cy={s.cy}
            r={s.r}
            fill={s.fill ?? 'none'}
            fillOpacity={s.fillOpacity}
            stroke={s.stroke}
            strokeWidth={s.strokeWidth}
          />
        )
      case 'ellipse':
        return (
          <ellipse
            key={i}
            cx={s.cx}
            cy={s.cy}
            rx={s.rx}
            ry={s.ry}
            fill={s.fill ?? 'none'}
            fillOpacity={s.fillOpacity}
            stroke={s.stroke}
            strokeWidth={s.strokeWidth}
            transform={s.transform}
          />
        )
      case 'rect':
        return (
          <rect
            key={i}
            x={s.x}
            y={s.y}
            width={s.w}
            height={s.h}
            rx={s.rx}
            fill={s.fill ?? 'none'}
            fillOpacity={s.fillOpacity}
            stroke={s.stroke}
            strokeWidth={s.strokeWidth}
            transform={s.transform}
          />
        )
    }
  })
}

function shapesToDataUrl(shapes: SvgShape[]): string {
  const body = shapes
    .map((s) => {
      const attrs: string[] = []
      const push = (k: string, v: string | number | undefined) => {
        if (v !== undefined) attrs.push(`${k}="${v}"`)
      }
      if (s.t === 'path') {
        push('d', s.d)
        push('fill', s.fill ?? 'none')
        push('fill-opacity', s.fillOpacity)
        push('stroke', s.stroke)
        push('stroke-width', s.strokeWidth)
        if (s.stroke) {
          push('stroke-linecap', 'round')
          push('stroke-linejoin', 'round')
        }
        return `<path ${attrs.join(' ')}/>`
      }
      if (s.t === 'circle') {
        push('cx', s.cx)
        push('cy', s.cy)
        push('r', s.r)
        push('fill', s.fill ?? 'none')
        push('fill-opacity', s.fillOpacity)
        push('stroke', s.stroke)
        push('stroke-width', s.strokeWidth)
        return `<circle ${attrs.join(' ')}/>`
      }
      if (s.t === 'ellipse') {
        push('cx', s.cx)
        push('cy', s.cy)
        push('rx', s.rx)
        push('ry', s.ry)
        push('fill', s.fill ?? 'none')
        push('fill-opacity', s.fillOpacity)
        push('stroke', s.stroke)
        push('stroke-width', s.strokeWidth)
        push('transform', s.transform)
        return `<ellipse ${attrs.join(' ')}/>`
      }
      push('x', s.x)
      push('y', s.y)
      push('width', s.w)
      push('height', s.h)
      push('rx', s.rx)
      push('fill', s.fill ?? 'none')
      push('fill-opacity', s.fillOpacity)
      push('stroke', s.stroke)
      push('stroke-width', s.strokeWidth)
      push('transform', s.transform)
      return `<rect ${attrs.join(' ')}/>`
    })
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="none">${body}</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

const WEATHER_SHAPES: Record<WeatherKey, SvgShape[]> = {
  sunny: [
    {
      t: 'path',
      d: 'M12 2.5V4.6M12 19.4V21.5M2.5 12H4.6M19.4 12H21.5M5.3 5.3L6.8 6.8M17.2 17.2L18.7 18.7M18.7 5.3L17.2 6.8M6.8 17.2L5.3 18.7',
      stroke: C.terracotta,
      strokeWidth: 1.9,
    },
    { t: 'circle', cx: 12, cy: 12, r: 5.4, fill: C.gold, stroke: C.ink, strokeWidth: 1.65 },
    { t: 'circle', cx: 12, cy: 12, r: 3.2, fill: C.amber },
  ],
  'partly-cloudy': [
    {
      t: 'path',
      d: 'M8.5 2.8V4.3M3.2 8.2H4.7M4.7 4.4L5.8 5.5M12.3 4.4L11.2 5.5',
      stroke: C.terracotta,
      strokeWidth: 1.7,
    },
    { t: 'circle', cx: 8.6, cy: 8.8, r: 3.9, fill: C.gold, stroke: C.ink, strokeWidth: 1.55 },
    {
      t: 'path',
      d: 'M7.5 19H17.2C19.2 19 20.8 17.45 20.8 15.5C20.8 13.75 19.5 12.3 17.8 12.05C17.35 9.65 15.25 7.85 12.7 7.85C9.95 7.85 7.7 9.95 7.5 12.65C5.75 12.95 4.4 14.45 4.4 16.25C4.4 17.8 5.75 19 7.5 19Z',
      fill: C.cream,
      stroke: C.ink,
      strokeWidth: 1.65,
    },
    { t: 'path', d: 'M7.2 17.2H17.4', stroke: C.sky, strokeWidth: 1.5 },
  ],
  cloudy: [
    {
      t: 'path',
      d: 'M9.8 13.8H18.4C20 13.8 21.2 12.6 21.2 11.05C21.2 9.65 20.15 8.5 18.8 8.35C18.4 6.4 16.7 4.95 14.65 4.95C12.4 4.95 10.6 6.65 10.45 8.85',
      fill: '#dde7f2',
      stroke: C.ink,
      strokeWidth: 1.55,
    },
    {
      t: 'path',
      d: 'M6.8 19H16.6C18.65 19 20.3 17.4 20.3 15.4C20.3 13.6 18.95 12.1 17.2 11.85C16.75 9.4 14.6 7.6 12 7.6C9.2 7.6 6.95 9.75 6.75 12.5C4.95 12.8 3.6 14.3 3.6 16.15C3.6 17.75 5 19 6.8 19Z',
      fill: C.cream,
      stroke: C.ink,
      strokeWidth: 1.65,
    },
  ],
  rainy: [
    {
      t: 'path',
      d: 'M6.8 14.8H17C18.95 14.8 20.5 13.3 20.5 11.4C20.5 9.7 19.25 8.3 17.6 8.05C17.15 5.75 15.1 4 12.6 4C9.95 4 7.8 6 7.6 8.6C5.85 8.9 4.5 10.35 4.5 12.1C4.5 13.65 5.55 14.8 6.8 14.8Z',
      fill: '#e3effa',
      stroke: C.ink,
      strokeWidth: 1.65,
    },
    {
      t: 'path',
      d: 'M8.5 17.1L7.3 20.3M12.5 17.1L11.2 20.8M16.5 17.1L15.3 20.3',
      stroke: '#5b97cf',
      strokeWidth: 1.85,
    },
  ],
  stormy: [
    {
      t: 'path',
      d: 'M6.6 14.4H17.1C19 14.4 20.5 12.95 20.5 11.1C20.5 9.45 19.3 8.1 17.7 7.85C17.25 5.6 15.2 3.9 12.7 3.9C10.05 3.9 7.9 5.85 7.7 8.4C5.95 8.7 4.5 10.1 4.5 11.85C4.5 13.3 5.45 14.4 6.6 14.4Z',
      fill: '#dfd3f3',
      stroke: C.ink,
      strokeWidth: 1.65,
    },
    {
      t: 'path',
      d: 'M12.9 12.6L9.7 17.1H12.4L11.2 21.2L15.4 16.1H12.6L12.9 12.6Z',
      fill: C.gold,
      stroke: C.ink,
      strokeWidth: 1.35,
    },
    { t: 'path', d: 'M7.2 16.8L6.3 19.2M17.4 16.8L16.5 19.2', stroke: C.sky, strokeWidth: 1.65 },
  ],
  snowy: [
    {
      t: 'path',
      d: 'M6.8 14.2H17C18.95 14.2 20.5 12.7 20.5 10.85C20.5 9.2 19.25 7.8 17.6 7.55C17.15 5.3 15.1 3.6 12.6 3.6C9.95 3.6 7.8 5.55 7.6 8.1C5.85 8.4 4.5 9.8 4.5 11.55C4.5 13.05 5.55 14.2 6.8 14.2Z',
      fill: '#eaf4fc',
      stroke: C.ink,
      strokeWidth: 1.65,
    },
    {
      t: 'path',
      d: 'M7.4 16.9V19.5M6.1 18.2H8.7M12 17.6V20.8M10.4 19.2H13.6M16.6 16.9V19.5M15.3 18.2H17.9',
      stroke: '#639ed4',
      strokeWidth: 1.6,
    },
  ],
  foggy: [
    {
      t: 'path',
      d: 'M6.8 13.4H17C18.8 13.4 20.2 12 20.2 10.25C20.2 8.7 19.05 7.4 17.5 7.15C17.05 5.05 15.1 3.5 12.7 3.5C10.15 3.5 8.1 5.35 7.9 7.75C6.2 8.05 4.9 9.4 4.9 11C4.9 12.35 5.75 13.4 6.8 13.4Z',
      fill: '#e9eff5',
      stroke: C.ink,
      strokeWidth: 1.65,
    },
    { t: 'path', d: 'M4.5 16.4H19.5M6.5 19.4H17.5', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'path', d: 'M8.5 16.4H15.5', stroke: C.mint, strokeWidth: 1.8 },
  ],
  rainbow: [
    { t: 'path', d: 'M3.6 17.2C3.6 11.8 7.35 7.4 12 7.4C16.65 7.4 20.4 11.8 20.4 17.2', stroke: C.terracotta, strokeWidth: 2.3 },
    { t: 'path', d: 'M6.1 17.2C6.1 13.2 8.75 9.95 12 9.95C15.25 9.95 17.9 13.2 17.9 17.2', stroke: C.gold, strokeWidth: 2.2 },
    { t: 'path', d: 'M8.6 17.2C8.6 14.65 10.12 12.5 12 12.5C13.88 12.5 15.4 14.65 15.4 17.2', stroke: C.mint, strokeWidth: 2.1 },
    {
      t: 'path',
      d: 'M3.2 18.8H9.2C10.2 18.8 11 18.05 11 17.1C11 16.2 10.3 15.5 9.4 15.45C9.1 14.4 8.15 13.65 7 13.65C5.7 13.65 4.65 14.6 4.55 15.85C3.65 16 3 16.75 3 17.65C3 18.3 3.1 18.8 3.2 18.8Z',
      fill: C.cream,
      stroke: C.ink,
      strokeWidth: 1.45,
    },
    {
      t: 'path',
      d: 'M14.2 18.8H20.2C21.1 18.8 21.8 18.1 21.8 17.2C21.8 16.35 21.15 15.65 20.3 15.6C20 14.55 19.05 13.8 17.9 13.8C16.65 13.8 15.6 14.75 15.5 15.95C14.6 16.1 13.95 16.85 13.95 17.7C13.95 18.35 14.05 18.8 14.2 18.8Z',
      fill: C.cream,
      stroke: C.ink,
      strokeWidth: 1.45,
    },
  ],
}

const MOOD_SHAPES: Record<MoodKey, SvgShape[]> = {
  happy: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: C.honey, stroke: C.ink, strokeWidth: 1.65 },
    { t: 'ellipse', cx: 7.4, cy: 13.4, rx: 1.6, ry: 0.95, fill: C.coral },
    { t: 'ellipse', cx: 16.6, cy: 13.4, rx: 1.6, ry: 0.95, fill: C.coral },
    { t: 'path', d: 'M7.9 10.4C8.4 9.5 9.5 9.5 10 10.4M14 10.4C14.5 9.5 15.6 9.5 16.1 10.4', stroke: C.ink, strokeWidth: 1.75 },
    { t: 'path', d: 'M8.8 14.1C9.6 15.55 10.7 16.2 12 16.2C13.3 16.2 14.4 15.55 15.2 14.1', stroke: C.ink, strokeWidth: 1.75 },
  ],
  loved: [
    { t: 'circle', cx: 12, cy: 12.3, r: 8.7, fill: C.blush, stroke: C.ink, strokeWidth: 1.65 },
    { t: 'ellipse', cx: 7.5, cy: 13.8, rx: 1.6, ry: 0.95, fill: C.coral },
    { t: 'ellipse', cx: 16.5, cy: 13.8, rx: 1.6, ry: 0.95, fill: C.coral },
    { t: 'path', d: 'M8.1 10.9C8.6 10.1 9.6 10.1 10.1 10.9M13.9 10.9C14.4 10.1 15.4 10.1 15.9 10.9', stroke: C.ink, strokeWidth: 1.7 },
    { t: 'path', d: 'M9.2 14.6C9.9 15.7 10.9 16.2 12 16.2C13.1 16.2 14.1 15.7 14.8 14.6', stroke: C.ink, strokeWidth: 1.7 },
    {
      t: 'path',
      d: 'M19.2 6.8C19.2 6.8 16.8 5.3 16.8 3.9C16.8 3.1 17.45 2.55 18.15 2.55C18.65 2.55 19.05 2.85 19.2 3.25C19.35 2.85 19.75 2.55 20.25 2.55C20.95 2.55 21.6 3.1 21.6 3.9C21.6 5.3 19.2 6.8 19.2 6.8Z',
      fill: C.terracotta,
      stroke: C.ink,
      strokeWidth: 1.15,
    },
  ],
  cool: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: C.gold, stroke: C.ink, strokeWidth: 1.65 },
    { t: 'rect', x: 5.5, y: 8.8, w: 5.6, h: 3.7, rx: 1.2, fill: C.ink },
    { t: 'rect', x: 12.9, y: 8.8, w: 5.6, h: 3.7, rx: 1.2, fill: C.ink },
    { t: 'path', d: 'M4.2 9.6H19.8', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'path', d: 'M7.1 9.8L8.3 11.3M14.5 9.8L15.7 11.3', stroke: '#ffffff', strokeWidth: 1.2 },
    { t: 'path', d: 'M9.3 15.4C10.7 16.3 12.7 16.1 14.8 14.6', stroke: C.ink, strokeWidth: 1.75 },
  ],
  yummy: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: C.honey, stroke: C.ink, strokeWidth: 1.65 },
    { t: 'ellipse', cx: 7.4, cy: 13.3, rx: 1.5, ry: 0.9, fill: C.coral },
    { t: 'ellipse', cx: 16.6, cy: 13.3, rx: 1.5, ry: 0.9, fill: C.coral },
    { t: 'path', d: 'M7.8 10.3C8.3 9.4 9.4 9.4 9.9 10.3M14.1 10.3C14.6 9.4 15.7 9.4 16.2 10.3', stroke: C.ink, strokeWidth: 1.7 },
    { t: 'path', d: 'M8.7 14C9.6 15.5 11.2 16 14.8 14.4', stroke: C.ink, strokeWidth: 1.7 },
    {
      t: 'path',
      d: 'M12.4 15.1C12.6 17.2 14.8 17.8 15.5 16.2C15.9 15.3 15.3 14.3 14.5 14.5',
      fill: C.terracotta,
      stroke: C.ink,
      strokeWidth: 1.35,
    },
  ],
  sleepy: [
    { t: 'circle', cx: 11.6, cy: 12.5, r: 8.5, fill: '#eee5fb', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'path', d: 'M7.5 11.4C8.1 12.2 9.2 12.2 9.8 11.4M13.4 11.4C14 12.2 15.1 12.2 15.7 11.4', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'circle', cx: 11.6, cy: 15.5, r: 1.15, fill: C.coral, stroke: C.ink, strokeWidth: 1.4 },
    { t: 'path', d: 'M17.2 3.2H20.4L17.2 6.6H20.4', stroke: C.ink, strokeWidth: 1.55 },
    { t: 'path', d: 'M14.2 6.8H16.2L14.2 9H16.2', stroke: '#6c92bf', strokeWidth: 1.4 },
  ],
  yawn: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: '#f9e6cf', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'path', d: 'M7.5 9.8L9.8 10.8L7.5 11.8M16.5 9.8L14.2 10.8L16.5 11.8', stroke: C.ink, strokeWidth: 1.6 },
    { t: 'ellipse', cx: 12, cy: 15.4, rx: 2.3, ry: 2.8, fill: C.terracotta, stroke: C.ink, strokeWidth: 1.6 },
    { t: 'circle', cx: 17.5, cy: 12.2, r: 1.1, fill: C.sky },
  ],
  sad: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: '#e5f0fb', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'path', d: 'M7.5 9.2L9.8 8.5M16.5 9.2L14.2 8.5', stroke: C.ink, strokeWidth: 1.5 },
    { t: 'circle', cx: 9, cy: 11.2, r: 1.1, fill: C.ink },
    { t: 'circle', cx: 15, cy: 11.2, r: 1.1, fill: C.ink },
    { t: 'path', d: 'M9.2 16.2C10.1 14.9 11 14.4 12 14.4C13 14.4 13.9 14.9 14.8 16.2', stroke: C.ink, strokeWidth: 1.7 },
    {
      t: 'path',
      d: 'M16.6 12.9C16.6 12.9 18.1 14.8 18.1 15.8C18.1 16.6 17.45 17.2 16.6 17.2C15.75 17.2 15.1 16.6 15.1 15.8C15.1 14.8 16.6 12.9 16.6 12.9Z',
      fill: C.sky,
      stroke: C.ink,
      strokeWidth: 1.2,
    },
  ],
  angry: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: '#fbd0c6', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'ellipse', cx: 7.4, cy: 13.6, rx: 1.6, ry: 0.95, fill: C.terracotta, fillOpacity: 0.45 },
    { t: 'ellipse', cx: 16.6, cy: 13.6, rx: 1.6, ry: 0.95, fill: C.terracotta, fillOpacity: 0.45 },
    { t: 'path', d: 'M7.4 8.8L10.4 10.3M16.6 8.8L13.6 10.3', stroke: C.ink, strokeWidth: 1.8 },
    { t: 'circle', cx: 9.1, cy: 11.6, r: 1.1, fill: C.ink },
    { t: 'circle', cx: 14.9, cy: 11.6, r: 1.1, fill: C.ink },
    { t: 'path', d: 'M9.1 16.2C10.2 14.8 13.8 14.8 14.9 16.2', stroke: C.ink, strokeWidth: 1.75 },
    { t: 'path', d: 'M16.8 5.2L15.9 6.8L17.6 6.7', stroke: '#d65c48', strokeWidth: 1.45 },
  ],
  sick: [
    { t: 'circle', cx: 12, cy: 12, r: 9, fill: '#e8f4ed', stroke: C.ink, strokeWidth: 1.65 },
    { t: 'ellipse', cx: 7.5, cy: 13.2, rx: 1.6, ry: 0.95, fill: C.coral },
    { t: 'ellipse', cx: 16.5, cy: 13.2, rx: 1.6, ry: 0.95, fill: C.coral },
    { t: 'path', d: 'M7.8 10.5H10.2M13.8 10.5H16.2', stroke: C.ink, strokeWidth: 1.7 },
    { t: 'path', d: 'M9.2 15.6C10.4 14.7 12.8 14.7 14 15.4', stroke: C.ink, strokeWidth: 1.65 },
    {
      t: 'path',
      d: 'M13.2 15.2L18.8 18.4C19.45 18.8 19.7 19.6 19.3 20.2C18.9 20.8 18.1 21 17.45 20.6L11.9 17.4',
      fill: C.cream,
      stroke: C.ink,
      strokeWidth: 1.4,
    },
    { t: 'path', d: 'M15.6 17.6L17.8 18.9', stroke: C.terracotta, strokeWidth: 1.7 },
  ],
  mindblown: [
    {
      t: 'path',
      d: 'M6.8 7.2C6.4 5.2 7.8 3.4 9.7 3.5C10.5 2.4 12.4 2.2 13.5 3.3C15.5 2.9 17.3 4.5 16.9 6.6',
      fill: C.blush,
      stroke: C.ink,
      strokeWidth: 1.55,
    },
    { t: 'path', d: 'M4.5 3.8L5.6 4.9M19.5 3.8L18.4 4.9M12 1.6V2.8', stroke: C.terracotta, strokeWidth: 1.7 },
    {
      t: 'path',
      d: 'M4.3 10.2C3.7 11.2 3.4 12.35 3.4 13.5C3.4 17.75 7.25 21 12 21C16.75 21 20.6 17.75 20.6 13.5C20.6 12.35 20.3 11.2 19.7 10.2H4.3Z',
      fill: C.honey,
      stroke: C.ink,
      strokeWidth: 1.65,
    },
    { t: 'circle', cx: 9, cy: 13.3, r: 1.35, fill: C.cream, stroke: C.ink, strokeWidth: 1.5 },
    { t: 'circle', cx: 15, cy: 13.3, r: 1.35, fill: C.cream, stroke: C.ink, strokeWidth: 1.5 },
    { t: 'circle', cx: 12, cy: 17.2, r: 1.65, fill: C.terracotta, stroke: C.ink, strokeWidth: 1.5 },
  ],
}

export function WeatherIcon({
  value,
  size = 20,
  className,
}: {
  value: string
  size?: number
  className?: string
}): JSX.Element {
  const key = normalizeWeather(value)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-label={WEATHER_LABELS[key]}
      role="img"
    >
      {renderShapesJsx(WEATHER_SHAPES[key])}
    </svg>
  )
}

export function MoodIcon({
  value,
  size = 20,
  className,
}: {
  value: string
  size?: number
  className?: string
}): JSX.Element {
  const key = normalizeMood(value)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-label={MOOD_LABELS[key]}
      role="img"
    >
      {renderShapesJsx(MOOD_SHAPES[key])}
    </svg>
  )
}

const WEATHER_URL_CACHE = new Map<WeatherKey, string>()
const MOOD_URL_CACHE = new Map<MoodKey, string>()

/** 供 Canvas 2D 导出使用的独立 data:image/svg+xml;utf8,... 地址 */
export function weatherSvgDataUrl(value: string): string {
  const key = normalizeWeather(value)
  let url = WEATHER_URL_CACHE.get(key)
  if (!url) {
    url = shapesToDataUrl(WEATHER_SHAPES[key])
    WEATHER_URL_CACHE.set(key, url)
  }
  return url
}

/** 供 Canvas 2D 导出使用的独立 data:image/svg+xml;utf8,... 地址 */
export function moodSvgDataUrl(value: string): string {
  const key = normalizeMood(value)
  let url = MOOD_URL_CACHE.get(key)
  if (!url) {
    url = shapesToDataUrl(MOOD_SHAPES[key])
    MOOD_URL_CACHE.set(key, url)
  }
  return url
}

// ---------- 物品与 24 分类双色调小图标 ----------

type SpecificIconKey =
  | 'pizza'
  | 'burger'
  | 'icecream'
  | 'citrus'
  | 'wine'
  | 'rabbit'
  | 'fish'
  | 'bird'
  | 'flower'
  | 'mushroom'
  | 'camera'
  | 'phone'
  | 'gamepad'
  | 'guitar'
  | 'bike'
  | 'plane'
  | 'train'
  | 'umbrella'
  | 'clock'

const SPECIFIC_THING_MAP: Record<string, SpecificIconKey> = {
  披萨: 'pizza',
  汉堡: 'burger',
  热狗: 'burger',
  冰淇淋: 'icecream',
  冰棍: 'icecream',
  柠檬: 'citrus',
  橙子: 'citrus',
  红酒: 'wine',
  高脚杯: 'wine',
  兔子: 'rabbit',
  金鱼: 'fish',
  小鱼: 'fish',
  小丑鱼: 'fish',
  小鸟: 'bird',
  鹦鹉: 'bird',
  鸭子: 'bird',
  企鹅: 'bird',
  蜂鸟: 'bird',
  小雏菊: 'flower',
  油菜花: 'flower',
  兰花: 'flower',
  花瓶: 'flower',
  蘑菇: 'mushroom',
  菌子: 'mushroom',
  相机: 'camera',
  拍立得: 'camera',
  手机: 'phone',
  游戏手柄: 'gamepad',
  游戏机: 'gamepad',
  吉他: 'guitar',
  电吉他: 'guitar',
  小提琴: 'guitar',
  班卓琴: 'guitar',
  自行车: 'bike',
  山地车: 'bike',
  小电驴: 'bike',
  摩托车: 'bike',
  飞机: 'plane',
  高铁: 'train',
  火车: 'train',
  公交车: 'train',
  雨伞: 'umbrella',
  时钟: 'clock',
  挂钟: 'clock',
  电子钟: 'clock',
  电子表: 'clock',
}

function renderSpecificThing(key: SpecificIconKey, sw: number): JSX.Element {
  switch (key) {
    case 'pizza':
      return (
        <>
          <path
            d="M4.2 7.2C8.8 4.4 15.2 4.4 19.8 7.2L12 20.2L4.2 7.2Z"
            fill={C.gold}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M5.6 9.5C9.6 7.3 14.4 7.3 18.4 9.5" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
          <circle cx="10.6" cy="12" r="1.15" fill="currentColor" />
          <circle cx="13.8" cy="13.8" r="1.05" fill="currentColor" />
        </>
      )
    case 'burger':
      return (
        <>
          <path
            d="M5 10.5C5 7.2 8.1 5 12 5C15.9 5 19 7.2 19 10.5H5Z"
            fill={C.gold}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M4.2 13.2H19.8" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
          <path
            d="M5.4 15.8H18.6C18.6 17.7 17 19 15 19H9C7 19 5.4 17.7 5.4 15.8Z"
            fill={C.amber}
            fillOpacity={0.45}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </>
      )
    case 'icecream':
      return (
        <>
          <path
            d="M8.5 11.2L12 20.2L15.5 11.2"
            fill={C.gold}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path
            d="M7.6 11.2C7.1 10.6 6.8 9.8 6.8 8.9C6.8 6.5 9.1 4.5 12 4.5C14.9 4.5 17.2 6.5 17.2 8.9C17.2 9.8 16.9 10.6 16.4 11.2H7.6Z"
            fill={C.coral}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </>
      )
    case 'citrus':
      return (
        <>
          <circle cx="12" cy="12" r="8" fill={C.gold} fillOpacity={0.65} stroke="currentColor" strokeWidth={sw} />
          <path d="M12 4.2V19.8M4.2 12H19.8M6.6 6.6L17.4 17.4M17.4 6.6L6.6 17.4" stroke="currentColor" strokeWidth={1.35} />
        </>
      )
    case 'wine':
      return (
        <>
          <path
            d="M7.4 4.4H16.6L15.8 10.4C15.5 12.6 13.9 14.2 12 14.2C10.1 14.2 8.5 12.6 8.2 10.4L7.4 4.4Z"
            fill={C.coral}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M8.2 8.8H15.8M12 14.2V19.6M8.8 19.6H15.2" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
        </>
      )
    case 'rabbit':
      return (
        <>
          <path
            d="M8.8 10.8V5.6C8.8 4.5 9.6 3.7 10.5 3.7C11.4 3.7 12 4.5 12 5.6V10.2M15.2 10.8V5.6C15.2 4.5 14.4 3.7 13.5 3.7C12.6 3.7 12 4.5 12 5.6"
            fill={C.coral}
            fillOpacity={0.45}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <circle cx="12" cy="14.8" r="5.4" fill={C.cream} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <circle cx="10.2" cy="14.2" r="0.85" fill="currentColor" />
          <circle cx="13.8" cy="14.2" r="0.85" fill="currentColor" />
        </>
      )
    case 'fish':
      return (
        <>
          <path
            d="M3.8 12C6.4 7.8 11.8 6.8 16.4 9.8L20.4 7.4V16.6L16.4 14.2C11.8 17.2 6.4 16.2 3.8 12Z"
            fill={C.sky}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <circle cx="8.6" cy="11.4" r="1" fill="currentColor" />
        </>
      )
    case 'bird':
      return (
        <>
          <path
            d="M5.4 15.8C5.4 11.4 8.6 7.2 13.4 7.2C16.2 7.2 18.2 9 18.2 11.6C18.2 15.4 14.6 18.2 9.4 18.2H4.4L6.8 15.8"
            fill={C.mint}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M18.2 10.2L20.8 11.1L18.2 12.2" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="14.8" cy="10.4" r="0.95" fill="currentColor" />
        </>
      )
    case 'flower':
      return (
        <>
          <circle cx="12" cy="7.2" r="2.8" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="16.6" cy="10.6" r="2.8" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="14.8" cy="16" r="2.8" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="9.2" cy="16" r="2.8" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="7.4" cy="10.6" r="2.8" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="12" cy="12" r="2.6" fill={C.gold} stroke="currentColor" strokeWidth={1.65} />
        </>
      )
    case 'mushroom':
      return (
        <>
          <path d="M9.6 13.4V18.4C9.6 19.4 10.4 20.2 11.4 20.2H12.6C13.6 20.2 14.4 19.4 14.4 18.4V13.4" stroke="currentColor" strokeWidth={sw} />
          <path
            d="M4.2 13.4C4.2 8.2 7.7 4.4 12 4.4C16.3 4.4 19.8 8.2 19.8 13.4H4.2Z"
            fill={C.coral}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <circle cx="9.4" cy="9.4" r="1" fill="currentColor" />
          <circle cx="14.4" cy="10.2" r="0.9" fill="currentColor" />
        </>
      )
    case 'camera':
      return (
        <>
          <rect x="4" y="6.8" width="16" height="12.2" rx="2.5" fill={C.gold} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <path d="M8.5 6.8L9.8 4.8H14.2L15.5 6.8" stroke="currentColor" strokeWidth={sw} strokeLinejoin="round" />
          <circle cx="12" cy="13" r="3" fill={C.mint} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.7} />
        </>
      )
    case 'phone':
      return (
        <>
          <rect x="6.8" y="3.6" width="10.4" height="16.8" rx="2.4" fill={C.sky} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <circle cx="12" cy="17.5" r="0.9" fill="currentColor" />
        </>
      )
    case 'gamepad':
      return (
        <>
          <rect x="3.5" y="7.4" width="17" height="10" rx="4.6" fill={C.lavender} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <path d="M8.4 10.6V14.2M6.6 12.4H10.2" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />
          <circle cx="15.2" cy="11.3" r="0.9" fill="currentColor" />
          <circle cx="17" cy="13.3" r="0.9" fill="currentColor" />
        </>
      )
    case 'guitar':
      return (
        <>
          <path d="M14.4 9.6L19.6 4.4M17.8 3.6L20.4 6.2" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
          <path
            d="M7.2 12.2C5.2 13.4 4.2 15.8 5.8 18.2C7.4 20.2 10.2 19.4 11.6 17.4C12.3 16.4 13.6 15.8 14.6 14.8C15.8 13.6 15.8 11.4 14.4 10C13 8.6 10.8 8.6 9.6 9.8C8.6 10.8 8.2 11.6 7.2 12.2Z"
            fill={C.amber}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <circle cx="10.4" cy="14.2" r="1.25" fill="currentColor" />
        </>
      )
    case 'bike':
      return (
        <>
          <circle cx="6.6" cy="15.6" r="3.4" fill={C.mint} fillOpacity={0.45} stroke="currentColor" strokeWidth={1.75} />
          <circle cx="17.4" cy="15.6" r="3.4" fill={C.mint} fillOpacity={0.45} stroke="currentColor" strokeWidth={1.75} />
          <path d="M6.6 15.6L10.6 9.6H15.2L12 15.6H6.6ZM15.2 9.6L17.4 15.6M9.4 9.6H11.8" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        </>
      )
    case 'plane':
      return (
        <path
          d="M20.2 4.6L14.4 19.6L11.2 13.4L4.2 10.4L20.2 4.6Z"
          fill={C.sky}
          fillOpacity={0.55}
          stroke="currentColor"
          strokeWidth={sw}
          strokeLinejoin="round"
        />
      )
    case 'train':
      return (
        <>
          <rect x="5.6" y="4.2" width="12.8" height="13.4" rx="3.2" fill={C.sky} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <path d="M5.8 11.2H18.2M8.2 17.8L6.6 20.2M15.8 17.8L17.4 20.2" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />
          <circle cx="9.2" cy="14.6" r="0.95" fill="currentColor" />
          <circle cx="14.8" cy="14.6" r="0.95" fill="currentColor" />
        </>
      )
    case 'umbrella':
      return (
        <>
          <path
            d="M3.8 12.2C4.4 7.6 7.8 4.4 12 4.4C16.2 4.4 19.6 7.6 20.2 12.2H3.8Z"
            fill={C.lavender}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M12 12.2V18C12 19.2 11.1 20 9.9 20C8.8 20 8 19.2 8 18.2" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
        </>
      )
    case 'clock':
      return (
        <>
          <circle cx="12" cy="12.2" r="8" fill={C.gold} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <path d="M12 8V12.4L15 14.2" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        </>
      )
  }
}

function renderCategoryThing(category: Category, sw: number): JSX.Element {
  switch (category) {
    case 'food':
      return (
        <>
          <path
            d="M4.2 12.2H19.8C19.4 16.6 16.1 19.6 12 19.6C7.9 19.6 4.6 16.6 4.2 12.2Z"
            fill={C.gold}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M6.2 8.8L19.2 5.2M7.6 10.6L19.6 7.8" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" />
        </>
      )
    case 'fruit':
      return (
        <>
          <path
            d="M12 7.8C8.4 7.4 6 9.8 6 13.2C6 16.9 8.8 19.8 12 19.8C15.2 19.8 18 16.9 18 13.2C18 9.8 15.6 7.4 12 7.8Z"
            fill={C.coral}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={sw}
          />
          <path d="M12 7.8C12 5.6 13.4 4.2 15.4 4M9.4 5.2C10.8 5.2 11.8 6.2 12 7.8" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />
        </>
      )
    case 'dessert':
      return (
        <>
          <path
            d="M5.2 13.2L12 7.6L18.8 10.8V18.2C18.8 19 18.1 19.6 17.3 19.6H6.7C5.9 19.6 5.2 19 5.2 18.2V13.2Z"
            fill={C.gold}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M5.4 15.2H18.6" stroke="currentColor" strokeWidth={1.6} />
          <circle cx="12" cy="5.8" r="1.7" fill={C.coral} stroke="currentColor" strokeWidth={1.55} />
        </>
      )
    case 'drink':
      return (
        <>
          <path
            d="M7.2 8.6H16.8L15.6 19.4H8.4L7.2 8.6Z"
            fill={C.mint}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M6.2 8.6H17.8M13.2 4L11.2 14.2" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
          <circle cx="10.2" cy="16.8" r="0.95" fill="currentColor" />
          <circle cx="13.4" cy="16.8" r="0.95" fill="currentColor" />
        </>
      )
    case 'coffee':
      return (
        <>
          <path
            d="M5.4 9.2H15.8V14.2C15.8 17 13.5 19.2 10.6 19.2C7.7 19.2 5.4 17 5.4 14.2V9.2Z"
            fill={C.amber}
            fillOpacity={0.5}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M15.8 10.6H17.6C18.9 10.6 19.8 11.5 19.8 12.8C19.8 14.1 18.9 15 17.6 15H15.8" stroke="currentColor" strokeWidth={1.75} />
          <path d="M8.6 4.4C8.2 5.6 9.2 6.2 8.8 7.2M12.4 4.4C12 5.6 13 6.2 12.6 7.2" stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" />
        </>
      )
    case 'cat':
      return (
        <>
          <path
            d="M5.2 10.4L6.2 4.6L10.2 7.8H13.8L17.8 4.6L18.8 10.4C19.4 11.6 19.6 13 19.4 14.4C18.8 17.8 15.8 19.8 12 19.8C8.2 19.8 5.2 17.8 4.6 14.4C4.4 13 4.6 11.6 5.2 10.4Z"
            fill={C.gold}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <circle cx="9.5" cy="13" r="1" fill="currentColor" />
          <circle cx="14.5" cy="13" r="1" fill="currentColor" />
          <path d="M11.1 15.4L12 16.3L12.9 15.4" stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" strokeLinejoin="round" />
        </>
      )
    case 'dog':
      return (
        <>
          <path
            d="M7.2 8.4C5 8.4 3.6 10.4 4.2 13.4C4.6 15.2 5.8 15.8 6.8 15.2M16.8 8.4C19 8.4 20.4 10.4 19.8 13.4C19.4 15.2 18.2 15.8 17.2 15.2"
            fill={C.amber}
            fillOpacity={0.45}
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
          />
          <circle cx="12" cy="13.2" r="6" fill={C.gold} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <circle cx="9.8" cy="12.2" r="0.95" fill="currentColor" />
          <circle cx="14.2" cy="12.2" r="0.95" fill="currentColor" />
          <ellipse cx="12" cy="14.8" rx="1.4" ry="1" fill="currentColor" />
        </>
      )
    case 'animal':
      return (
        <>
          <ellipse cx="12" cy="15.4" rx="4.2" ry="3.4" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <circle cx="6.6" cy="10.8" r="1.7" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="10" cy="8.2" r="1.7" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="14" cy="8.2" r="1.7" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
          <circle cx="17.4" cy="10.8" r="1.7" fill={C.coral} fillOpacity={0.55} stroke="currentColor" strokeWidth={1.6} />
        </>
      )
    case 'plant':
      return (
        <>
          <path d="M12 19.6V10.6" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
          <path
            d="M12 13.4C8.2 13.4 5.6 10.8 6 7C9.8 6.6 12 9.2 12 13.4Z"
            fill={C.mint}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <path
            d="M12 11.4C15.6 11.4 18.2 8.8 17.8 5.2C14.2 4.8 12 7.4 12 11.4Z"
            fill={C.mint}
            fillOpacity={0.6}
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinejoin="round"
          />
          <path d="M8.4 19.6H15.6" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" />
        </>
      )
    case 'stationery':
      return (
        <>
          <path
            d="M14.8 4.6L19.4 9.2L9.2 19.4L4.4 19.8L4.8 15L14.8 4.6Z"
            fill={C.gold}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M13 6.5L17.5 11" stroke="currentColor" strokeWidth={1.6} />
        </>
      )
    case 'book':
      return (
        <>
          <path
            d="M12 6.6C10.2 5.4 7.4 5.2 4.4 5.8V18.2C7.4 17.6 10.2 17.8 12 19C13.8 17.8 16.6 17.6 19.6 18.2V5.8C16.6 5.2 13.8 5.4 12 6.6Z"
            fill={C.sky}
            fillOpacity={0.5}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M12 6.6V19" stroke="currentColor" strokeWidth={1.65} />
        </>
      )
    case 'digital':
      return (
        <>
          <rect x="4.8" y="5.4" width="14.4" height="10.2" rx="2" fill={C.sky} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <path d="M3.4 18.6H20.6" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
        </>
      )
    case 'clothing':
      return (
        <path
          d="M8.8 4.8L12 7.2L15.2 4.8L20 7.8L18 11.4L16 10.2V19.2H8V10.2L6 11.4L4 7.8L8.8 4.8Z"
          fill={C.lavender}
          fillOpacity={0.55}
          stroke="currentColor"
          strokeWidth={sw}
          strokeLinejoin="round"
        />
      )
    case 'beauty':
      return (
        <>
          <path d="M9.4 11.2V6.6L14.6 4.4V11.2" fill={C.coral} fillOpacity={0.65} stroke="currentColor" strokeWidth={1.7} strokeLinejoin="round" />
          <rect x="8.2" y="11.2" width="7.6" height="8.6" rx="1.5" fill={C.gold} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <path d="M18.2 5.6V8.4M16.8 7H19.6" stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" />
        </>
      )
    case 'home':
      return (
        <>
          <path
            d="M4.2 11.2L12 4.6L19.8 11.2"
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M6.4 9.8V18.6C6.4 19.26 6.94 19.8 7.6 19.8H16.4C17.06 19.8 17.6 19.26 17.6 18.6V9.8"
            fill={C.gold}
            fillOpacity={0.5}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M10.3 19.8V14.4H13.7V19.8" stroke="currentColor" strokeWidth={1.65} strokeLinejoin="round" />
        </>
      )
    case 'kitchen':
      return (
        <>
          <circle cx="10.4" cy="11.8" r="6.2" fill={C.gold} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <circle cx="10.4" cy="11.8" r="2.2" fill={C.amber} stroke="currentColor" strokeWidth={1.5} />
          <path d="M15.2 15.8L20 19.6" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" />
        </>
      )
    case 'toy':
      return (
        <>
          <circle cx="7.2" cy="7.4" r="2.4" fill={C.amber} fillOpacity={0.5} stroke="currentColor" strokeWidth={1.65} />
          <circle cx="16.8" cy="7.4" r="2.4" fill={C.amber} fillOpacity={0.5} stroke="currentColor" strokeWidth={1.65} />
          <circle cx="12" cy="13" r="6.2" fill={C.gold} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <circle cx="9.8" cy="11.8" r="0.9" fill="currentColor" />
          <circle cx="14.2" cy="11.8" r="0.9" fill="currentColor" />
          <circle cx="12" cy="14.4" r="1.2" fill="currentColor" />
        </>
      )
    case 'sport':
      return (
        <>
          <circle cx="12" cy="12" r="8" fill={C.amber} fillOpacity={0.55} stroke="currentColor" strokeWidth={sw} />
          <path
            d="M4.2 12H19.8M12 4.2V19.8M6.6 6.4C9.2 9.4 9.2 14.6 6.6 17.6M17.4 6.4C14.8 9.4 14.8 14.6 17.4 17.6"
            stroke="currentColor"
            strokeWidth={1.45}
          />
        </>
      )
    case 'music':
      return (
        <>
          <path d="M9.6 16.8V6.8L18.4 5V15" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="7.4" cy="16.8" r="2.3" fill={C.lavender} fillOpacity={0.65} stroke="currentColor" strokeWidth={1.7} />
          <circle cx="16.2" cy="15" r="2.3" fill={C.lavender} fillOpacity={0.65} stroke="currentColor" strokeWidth={1.7} />
        </>
      )
    case 'travel':
      return (
        <>
          <path
            d="M5.2 12.2L7.2 7.4H16.8L18.8 12.2H20V16.6H4V12.2H5.2Z"
            fill={C.sky}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <circle cx="7.8" cy="16.8" r="1.8" fill={C.cream} stroke="currentColor" strokeWidth={1.65} />
          <circle cx="16.2" cy="16.8" r="1.8" fill={C.cream} stroke="currentColor" strokeWidth={1.65} />
        </>
      )
    case 'scenery':
      return (
        <>
          <circle cx="16.6" cy="7.2" r="2.3" fill={C.gold} stroke="currentColor" strokeWidth={1.6} />
          <path
            d="M3.6 18.8L9.6 9.4L13.8 15.2L16.4 11.8L20.4 18.8H3.6Z"
            fill={C.mint}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </>
      )
    case 'shop':
      return (
        <>
          <path
            d="M6.2 8.8H17.8L18.8 19.4H5.2L6.2 8.8Z"
            fill={C.coral}
            fillOpacity={0.55}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M9.2 8.8V7C9.2 5.45 10.45 4.2 12 4.2C13.55 4.2 14.8 5.45 14.8 7V8.8" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" />
        </>
      )
    case 'health':
      return (
        <>
          <rect x="4.6" y="6.6" width="14.8" height="12.4" rx="2.6" fill={C.mint} fillOpacity={0.5} stroke="currentColor" strokeWidth={sw} />
          <path d="M9.4 6.6V5C9.4 4.34 9.94 3.8 10.6 3.8H13.4C14.06 3.8 14.6 4.34 14.6 5V6.6" stroke="currentColor" strokeWidth={1.65} />
          <path d="M12 10.2V15.4M9.4 12.8H14.6" stroke="currentColor" strokeWidth={1.85} strokeLinecap="round" />
        </>
      )
    case 'generic':
      return (
        <>
          <path
            d="M11.4 3.8L13.4 9.2L18.8 11.2L13.4 13.2L11.4 18.6L9.4 13.2L4 11.2L9.4 9.2L11.4 3.8Z"
            fill={C.gold}
            fillOpacity={0.65}
            stroke="currentColor"
            strokeWidth={sw}
            strokeLinejoin="round"
          />
          <path d="M18.6 4.2V7.2M17.1 5.7H20.1" stroke="currentColor" strokeWidth={1.65} strokeLinecap="round" />
        </>
      )
  }
}

/** 覆盖全部 24 个分类及高频具体物品的双色调小图标 */
export function ThingIcon({
  thing,
  size = 16,
  className,
}: {
  thing: Thing | null
  size?: number
  className?: string
}): JSX.Element {
  const sw = 1.85
  const specific = thing?.name ? SPECIFIC_THING_MAP[thing.name] : undefined
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      {specific ? renderSpecificThing(specific, sw) : renderCategoryThing(thing?.category ?? 'generic', sw)}
    </svg>
  )
}

/** 抠图扫描取景框：四角裁切准星 + 带 pathLength="100" 的动态缝线回路 */
export function ScanFrameSvg({ phase, className }: { phase: string; className?: string }): JSX.Element {
  const isThink = phase === 'think'
  const mainStroke = isThink ? '#ffe08a' : '#ffffff'
  const cornerStroke = isThink ? '#ffd88a' : '#fffaf2'

  return (
    <svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" aria-hidden="true">
      {/* 四角手账取景准星 */}
      <path
        d="M9 22V13C9 10.8 10.8 9 13 9H22M78 9H87C89.2 9 91 10.8 91 13V22M91 78V87C91 89.2 89.2 91 87 91H78M22 91H13C10.8 91 9 89.2 9 87V78"
        stroke={cornerStroke}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.92}
      />
      {/* 四边中点微刻度 */}
      <path
        d="M50 8.5V11.2M91.5 50H88.8M50 91.5V88.8M8.5 50H11.2"
        stroke={cornerStroke}
        strokeWidth={1.5}
        strokeLinecap="round"
        opacity={0.75}
      />
      {/* 闭合贴纸刀模虚线路径（与剪刀轨迹 inset: 14% 完全贴合） */}
      <path
        d="M24 14H76A10 10 0 0 1 86 24V76A10 10 0 0 1 76 86H24A10 10 0 0 1 14 76V24A10 10 0 0 1 24 14Z"
        pathLength={100}
        stroke={mainStroke}
        strokeWidth={1.55}
        strokeLinecap="round"
        strokeDasharray="2.8 2.2"
        style={{ animation: 'ants 0.6s linear infinite' }}
      />
    </svg>
  )
}
