import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import TrustSafetyConsole from '../../../components/trust-safety-console'
import { getAuthenticatedIdentity, isAdminEmail } from '../../../server/admin-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function AdminPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fadmin')
  }

  const identity = await getAuthenticatedIdentity()
  if (!identity) redirect('/?error=sign-in-required')
  if (!isAdminEmail(identity.email)) redirect('/app?error=admin-access-required')

  return <TrustSafetyConsole />
}
