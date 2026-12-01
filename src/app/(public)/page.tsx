import { cookies, headers } from 'next/headers'
import { isSafeInternalPath } from '../../server/auth/access'
import { countryNoticeForCode } from '../../server/country-availability'
import AgeConfirmation from '../../components/age-confirmation'
import HomePageContent from '../../components/home-page'

export const dynamic = 'force-dynamic'

interface PublicHomePageProps {
  searchParams: Promise<{ next?: string; error?: string }>
}

const authErrors: Record<string, string> = {
  'age-confirmation-required': 'Confirm that you are 18 or older before signing in.',
  'account-unavailable': 'This account is not available.',
  'country-unavailable': 'Cherryy is not available in your country.',
  'email-unverified': 'Google did not confirm this email address. Use a verified Google account.',
  'oauth-callback': 'Google sign-in could not be completed. Try again.',
  'oauth-cancelled': 'Google sign-in was cancelled. Choose Continue with Google to try again.',
  'oauth-exchange':
    'Google returned a sign-in code, but it could not be verified. Check the Supabase redirect URL and try again.',
  'oauth-missing-code':
    'Google returned without a sign-in code. Add https://www.cherryy.name.ng/auth/callback to Supabase Auth redirect URLs.',
  'oauth-provider':
    'Google could not complete sign-in. Check that the Google provider is enabled in Supabase.',
  'oauth-verifier-missing':
    'Your browser did not send the temporary sign-in cookie. Start again on www.cherryy.name.ng, allow cookies, and do not switch between www and the bare domain.',
  'oauth-session':
    'Google sign-in completed, but Cherryy could not load your session. Allow cookies and try again.',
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
      countryNotice={countryNotice}
    />
  )
}
