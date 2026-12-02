import { Link } from 'react-router-dom'

export type LegalPageKind = 'terms' | 'privacy' | 'community' | 'safety'

const legalContent: Record<LegalPageKind, { title: string; summary: string }> = {
  terms: {
    title: 'Terms',
    summary:
      'These placeholder terms describe the rules for using Cherryy and the responsibilities of members.',
  },
  privacy: {
    title: 'Privacy',
    summary:
      'Cherryy stores the information needed to run your account and show compatible people nearby. Your exact date of birth and precise location are never shown to other members.',
  },
  community: {
    title: 'Community rules',
    summary:
      'These placeholder rules set expectations for respectful, consensual interactions on Cherryy.',
  },
  safety: {
    title: 'Safety',
    summary:
      'This placeholder safety guide covers practical steps for protecting yourself when meeting someone new.',
  },
}

export default function LegalPage({ kind }: { kind: LegalPageKind }) {
  const content = legalContent[kind]
  return (
    <main className="cherry-legal-page">
      <header className="cherry-site-header">
        <Link className="cherry-wordmark" to="/">
          Cherryy
        </Link>
        <Link className="cherry-text-link" to="/">
          Back to Cherryy
        </Link>
      </header>
      <article className="cherry-legal-content">
        <p className="cherry-kicker">The important part</p>
        <h1>{content.title}</h1>
        <p className="cherry-review-notice">Placeholder content. Needs legal review.</p>
        <p>{content.summary}</p>
        {kind === 'privacy' && (
          <>
            <h2>What we store</h2>
            <p>
              Your account keeps your email address and a securely stored password, your profile and
              preferences, your photos, and your conversations with matches. Your date of birth is
              checked to confirm you are an adult. Other members see your age, not your date of
              birth.
            </p>
            <h2>How location works</h2>
            <p>
              You choose a city for discovery. Cherryy stores that city and coarse coordinates
              rounded to about a kilometre; precise browser coordinates are not saved. Other members
              see your city and a distance band, never your coordinates. If you turn on travel mode,
              the temporary city and its end date are used until it expires or you switch it off.
            </p>
            <h2>Your choices</h2>
            <p>
              Settings lets you change your profile and visibility, pause discovery, export your
              data, or request account deletion. Exports are sent through a private link that
              expires after seven days. Account deletion removes your profile and photos and clears
              chat-room storage; limited audit records may be retained in anonymized form for
              safety.
            </p>
          </>
        )}
        <h2>Before you continue</h2>
        <p>
          This page is a draft for product review only. It is not legal advice and does not replace
          the final policy approved for Cherryy’s launch.
        </p>
        <p>
          For help with an account or a safety concern, use the in-product reporting tools when
          available. Final contact details and procedures need to be added before release.
        </p>
      </article>
      <footer className="cherry-legal-footer">
        {Object.entries(legalContent).map(([path, page]) => (
          <Link key={path} to={`/legal/${path}`}>
            {page.title}
          </Link>
        ))}
      </footer>
    </main>
  )
}
