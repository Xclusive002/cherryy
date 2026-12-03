export default function LoadingIndicator({ label }: { label: string }) {
  return (
    <span className="loading-indicator" role="status">
      <span aria-hidden="true" className="loading-spinner" />
      <span>{label}</span>
    </span>
  )
}
