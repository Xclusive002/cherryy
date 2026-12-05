import { cookies, headers } from 'next/headers'
import { isSafeInternalPath } from '../../server/auth/access'
import { countryNoticeForCode } from '../../server/country-availability'
import AgeConfirmation from '../../components/age-confirmation'
import HomePageContent from '../../components/home-page'
import LandingDetails from '../../components/landing-details'

export const dynamic = 'force-dynamic'

interface PublicHomePageProps {
  searchParams: Promise<{ next?: string; error?: string }>
}

const authErrors: Record<string, string> = {
  'age-confirmation-required': 'Confirm that you are 18 or older before signing in.',
  'account-unavailable': 'This account is not available.',
  'country-unavailable': 'Cherryy is not available in your country.',
  'email-confirmation-invalid':
    'That verification link is missing information or has expired. Sign in and request a new one.',
  'email-confirmation-failed':
    'Your email could not be verified. Request a fresh link and try again.',
  'email-verifier-missing':
    'This confirmation link needs the browser where you created your account. Request a fresh link, or use the confirmation link from the same browser.',
  'profile-setup': 'Your profile could not be created. Try signing in again.',
  'session-cleanup': 'This account could not be signed out safely. Contact support.',
  'sign-in-required': 'Sign in to continue.',
}

export default async function PublicHomePage({ searchParams }: PublicHomePageProps) {
  const params = await searchParams
  const nextParam = params.next ?? null
  const nextPath = isSafeInternalPath(nextParam) ? nextParam : '/'
  const cookieStore = await cookies()
  const requestHeaders = await headers()
  const countryNotice = countryNoticeForCode(requestHeaders.get('x-vercel-ip-country'))

  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    return <AgeConfirmation nextPath={nextPath} />
  }

  return (
    <HomePageContent
      initialError={params.error ? authErrors[params.error] : undefined}
      initialNotice={
        params.error === 'email-verified'
          ? 'Your email is confirmed. Sign in to continue.'
          : undefined
      }
      initialMode={params.error || nextPath !== '/' ? 'signin' : 'signup'}
      countryNotice={countryNotice}
    >
      <LandingDetails />
    </HomePageContent>
  )
}
