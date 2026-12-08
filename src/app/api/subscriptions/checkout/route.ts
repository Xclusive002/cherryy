import { POST as initializePayment } from '../../payments/initialize/route'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  return initializePayment(request)
}
