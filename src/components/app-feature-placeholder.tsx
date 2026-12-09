import Link from 'next/link'

export default function AppFeaturePlaceholder({
  eyebrow,
  title,
  description,
  actionLabel,
  actionHref,
}: {
  eyebrow: string
  title: string
  description: string
  actionLabel: string
  actionHref: string
}) {
  return (
    <main className="app-feature-placeholder">
      <p className="home-eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      <p className="app-feature-placeholder-copy">{description}</p>
      <Link className="home-action" href={actionHref}>
        {actionLabel}
      </Link>
    </main>
  )
}
