'use client'

export default function ChatShellSearch() {
  return (
    <label className="app-shell-search chat-shell-search">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="10.8" cy="10.8" r="6.8" />
        <path d="m16 16 4.5 4.5" />
      </svg>
      <span className="visually-hidden">Search chats</span>
      <input
        aria-label="Search chats"
        onChange={(event) => {
          window.dispatchEvent(
            new CustomEvent('cherryy:chat-search', { detail: event.currentTarget.value }),
          )
        }}
        placeholder="Search chats"
        type="search"
      />
    </label>
  )
}
