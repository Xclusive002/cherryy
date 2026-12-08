import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import MonetizationAdminConsole from '../../../../components/monetization-admin-console'
import { getMonetizationAdmin } from '../../../../server/admin-access'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function MonetizationAdminPage() {
  const cookieStore = await cookies()
  if (cookieStore.get('cherryy_age_confirmed')?.value !== '1') {
    redirect('/?next=%2Fadmin%2Fmonetization')
  }
  const { identity, role } = await getMonetizationAdmin()
  if (!identity || !role) redirect('/?error=admin-access-required')
  return <MonetizationAdminConsole role={role} />
}
