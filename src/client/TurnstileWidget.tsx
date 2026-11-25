import { useEffect, useRef, useState } from 'react'

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string
      callback: (token: string) => void
      'expired-callback': () => void
      'error-callback': () => void
      theme?: 'light' | 'dark' | 'auto'
    },
  ): string
  remove(widgetId: string): void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

interface SecurityConfig {
  turnstileSiteKey: string | null
}

export default function TurnstileWidget({ onToken }: { onToken: (token: string) => void }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let widgetId: string | null = null
    let script: HTMLScriptElement | null = null
    const render = async () => {
      if (!active || !containerRef.current || !window.turnstile) return
      try {
        const response = await fetch('/api/security-config')
        if (!response.ok) throw new Error('The security check could not be loaded.')
        const config = (await response.json()) as SecurityConfig
        if (!config.turnstileSiteKey) {
          setError('The security check is not configured. Try again later.')
          return
        }
        widgetId = window.turnstile.render(containerRef.current, {
          sitekey: config.turnstileSiteKey,
          theme: 'dark',
          callback: onToken,
          'expired-callback': () => onToken(''),
          'error-callback': () => {
            onToken('')
            setError('The security check could not be completed. Try again.')
          },
        })
      } catch (reason) {
        setError(
          reason instanceof Error ? reason.message : 'The security check could not be loaded.',
        )
      }
    }

    if (window.turnstile) {
      void render()
    } else {
      script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.async = true
      script.defer = true
      script.onload = () => void render()
      script.onerror = () =>
        setError('The security check could not be loaded. Check your connection.')
      document.head.append(script)
    }

    return () => {
      active = false
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId)
      if (script?.parentElement) script.remove()
    }
  }, [onToken])

  return (
    <div className="turnstile-field">
      <div ref={containerRef} />
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
