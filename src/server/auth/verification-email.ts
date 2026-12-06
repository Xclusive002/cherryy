import { createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, isNull, lte } from 'drizzle-orm'
import { z } from 'zod'
import { getPublicEnv } from '../../env'
import { getAuthDatabase } from '../db/auth-runtime'
import { emailVerificationTokens } from '../db/schema'
import { EmailDeliveryError, ResendEmailProvider, type EmailProvider } from '../email-notifications'

export const EMAIL_VERIFICATION_TTL_MS = 60 * 60 * 1000

const emailProviderConfig = z.object({
  apiKey: z.string().min(1),
  from: z.string().min(1),
})

export function getConfirmationEmailProvider(): EmailProvider | null {
  const parsed = emailProviderConfig.safeParse({
    apiKey: process.env.RESEND_API_KEY,
    from: process.env.EMAIL_FROM,
  })
  if (!parsed.success) return null
  return new ResendEmailProvider(parsed.data.apiKey, parsed.data.from)
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function createVerificationEmail(verificationUrl: string) {
  const safeUrl = escapeHtml(verificationUrl)
  return {
    subject: 'Add your purple check on Cherryy',
    text: [
      'A little extra trust looks good on you.',
      '',
      'Verify the email linked to your Cherryy profile to add the purple check:',
      verificationUrl,
      '',
      'Your account is already ready to use. This optional check shows that you control this email address.',
      '',
      'If you did not create this account, you can ignore this email.',
      'Cherryy is for adults 18 and older.',
    ].join('\n'),
    html: `<!doctype html>
<html lang="en">
  <body style="margin:0;background:#0E0B2B;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#EDE9FF;">
    <div style="max-width:560px;margin:0 auto;">
      <p style="margin:0 0 24px;color:#C9C6FF;font-size:15px;font-weight:700;letter-spacing:0.02em;">Cherryy</p>
      <div style="background:#EDE9FF;border-radius:28px 28px 8px 28px;padding:36px 32px;color:#0E0B2B;">
        <p style="margin:0 0 12px;color:#5B43B8;font-size:14px;font-weight:700;">A little extra trust looks good on you</p>
        <h1 style="margin:0 0 16px;font-size:30px;line-height:1.15;">Add your purple check.</h1>
        <p style="margin:0 0 24px;font-size:16px;line-height:1.6;">Verify the email linked to your Cherryy profile. Your account is already ready to use; this optional check shows that you control this email address.</p>
        <p style="margin:0 0 28px;">
          <a href="${safeUrl}" style="display:inline-block;border-radius:999px;background:#2B3CFF;padding:15px 24px;color:#FFFFFF;font-size:16px;font-weight:700;text-decoration:none;">Verify my email</a>
        </p>
        <p style="margin:0;color:#494568;font-size:14px;line-height:1.6;">If you did not request this link, you can ignore this email.</p>
      </div>
      <p style="margin:20px 4px 0;color:#C9C6FF;font-size:12px;line-height:1.5;">For adults 18 and older. One small check, then back to the good part.</p>
    </div>
  </body>
</html>`,
  }
}

export async function sendEmailVerification(
  provider: EmailProvider,
  userId: string,
  email: string,
): Promise<void> {
  const token = randomBytes(32).toString('base64url')
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const db = getAuthDatabase()
  await db.delete(emailVerificationTokens).where(lte(emailVerificationTokens.expiresAt, new Date()))
  const [verification] = await db
    .insert(emailVerificationTokens)
    .values({
      userId,
      tokenHash,
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    })
    .returning({ id: emailVerificationTokens.id })
  if (!verification) throw new Error('Email verification token could not be created.')

  const verificationUrl = new URL('/auth/callback', getPublicEnv().NEXT_PUBLIC_APP_URL)
  verificationUrl.searchParams.set('verification_token', token)

  try {
    await provider.send({
      to: email,
      ...createVerificationEmail(verificationUrl.toString()),
    })
  } catch (deliveryError) {
    try {
      await db
        .delete(emailVerificationTokens)
        .where(eq(emailVerificationTokens.id, verification.id))
    } catch {
      throw new Error('Email delivery failed and its verification token could not be removed.')
    }
    throw deliveryError
  }
}

export async function consumeEmailVerificationToken(token: string): Promise<string | null> {
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const now = new Date()
  const [verification] = await getAuthDatabase()
    .update(emailVerificationTokens)
    .set({ consumedAt: now })
    .where(
      and(
        eq(emailVerificationTokens.tokenHash, tokenHash),
        gt(emailVerificationTokens.expiresAt, now),
        isNull(emailVerificationTokens.consumedAt),
      ),
    )
    .returning({ userId: emailVerificationTokens.userId })
  return verification?.userId ?? null
}

export async function restoreEmailVerificationToken(userId: string, token: string): Promise<void> {
  const tokenHash = createHash('sha256').update(token).digest('hex')
  await getAuthDatabase()
    .update(emailVerificationTokens)
    .set({ consumedAt: null })
    .where(
      and(
        eq(emailVerificationTokens.userId, userId),
        eq(emailVerificationTokens.tokenHash, tokenHash),
      ),
    )
}

export function emailDeliveryStatus(error: unknown): number | null {
  return error instanceof EmailDeliveryError ? error.status : null
}

export function verificationDeliveryMessage(error: unknown): string {
  if (!(error instanceof EmailDeliveryError)) {
    return 'Cherryy could not reach Resend. Check the email service and try again.'
  }
  if (error.reason === 'domain-unverified') {
    return 'Resend says this sender domain is not verified. Confirm the domain is verified in the same Resend account or team as RESEND_API_KEY, that EMAIL_FROM uses that exact domain, and that both settings are set for the active Vercel environment. Redeploy after changing them.'
  }
  if (error.reason === 'testing-restriction') {
    return 'Resend is limiting delivery to its test recipient. Verify a sending domain in the same Resend account as RESEND_API_KEY, then use an EMAIL_FROM address on that domain.'
  }
  if (error.reason === 'restricted-api-key') {
    return "Resend rejected this API key's permissions. Create or update a key with email-sending permission in the same Resend account as the verified domain, then update the active Vercel environment and redeploy."
  }
  if (error.reason === 'sender-rejected') {
    return 'Resend rejected EMAIL_FROM. Use a valid sender address on the exact verified domain in the same Resend account as RESEND_API_KEY, and redeploy after updating Vercel.'
  }
  if (error.status === 401) {
    return 'Resend rejected the API key. Check RESEND_API_KEY in the active Vercel environment, then redeploy.'
  }
  if (error.status === 403) {
    return 'Resend returned a 403. Confirm EMAIL_FROM uses the exact verified domain, RESEND_API_KEY and that domain belong to the same Resend account or team, and both settings are set for the active Vercel environment. Redeploy after changing them.'
  }
  if (error.status === 422) {
    return 'Resend rejected the sender or recipient. Check EMAIL_FROM and confirm the address can receive email.'
  }
  if (error.status === 429) {
    return 'Resend is rate-limiting email delivery. Wait a little, then try again.'
  }
  return 'Resend could not deliver the message. Check the API key and verified sender in Resend.'
}
