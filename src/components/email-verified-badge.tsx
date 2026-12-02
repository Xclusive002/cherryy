export default function EmailVerifiedBadge({ label = false }: { label?: boolean }) {
  return (
    <span aria-label="Email verified" className="email-verified-badge" title="Email verified">
      <svg aria-hidden="true" viewBox="0 0 20 20">
        <path d="m5 10 3.2 3.2L15.5 6" />
      </svg>
      {label && <span>Email verified</span>}
    </span>
  )
}
