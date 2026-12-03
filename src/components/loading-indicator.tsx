type LoadingVariant = 'page' | 'feed' | 'list' | 'conversation' | 'form' | 'location' | 'inline'

export default function LoadingIndicator({
  label,
  variant = 'list',
}: {
  label: string
  variant?: LoadingVariant
}) {
  return (
    <span
      className={`loading-skeleton loading-skeleton--${variant}`}
      role="status"
      aria-label={label}
    >
      {variant === 'page' ? (
        <>
          <span className="loading-skeleton-brand" aria-hidden="true" />
          <span className="loading-skeleton-page-heading" aria-hidden="true" />
          <span className="loading-skeleton-page-content" aria-hidden="true">
            <span className="loading-skeleton-photo" />
            <span className="loading-skeleton-bars">
              <span />
              <span />
              <span />
            </span>
          </span>
        </>
      ) : (
        <>
          {variant === 'feed' && <span className="loading-skeleton-photo" aria-hidden="true" />}
          <span className="loading-skeleton-bars" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </>
      )}
    </span>
  )
}
