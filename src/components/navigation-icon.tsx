import type { AppTabIcon } from './app-navigation'

export default function NavigationIcon({
  tab,
  active = false,
}: {
  tab: AppTabIcon
  active?: boolean
}) {
  if (tab === 'nearby') {
    return (
      <svg aria-hidden="true" data-active={active} viewBox="0 0 24 24">
        <path d="M20 10.1c0 5.2-8 11.4-8 11.4S4 15.3 4 10.1a8 8 0 1 1 16 0Z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
    )
  }
  if (tab === 'chat') {
    return (
      <svg aria-hidden="true" data-active={active} viewBox="0 0 24 24">
        <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-2.5 2v-5.3A7.5 7.5 0 1 1 20 11.5Z" />
        <path d="M8 11.5h8M8 8.5h5" />
      </svg>
    )
  }
  if (tab === 'profile') {
    return (
      <svg aria-hidden="true" data-active={active} viewBox="0 0 24 24">
        <circle cx="12" cy="8" r="3.5" />
        <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
      </svg>
    )
  }
  if (tab === 'search') {
    return (
      <svg aria-hidden="true" data-active={active} viewBox="0 0 24 24">
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </svg>
    )
  }
  if (tab === 'friends') {
    return (
      <svg aria-hidden="true" data-active={active} viewBox="0 0 24 24">
        <circle cx="9" cy="8" r="3" />
        <path d="M3 19a6 6 0 0 1 12 0m3-13v6m-3-3h6" />
      </svg>
    )
  }
  return (
    <svg aria-hidden="true" data-active={active} viewBox="0 0 24 24">
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </svg>
  )
}
