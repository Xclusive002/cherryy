const AGE_COOKIE = 'cherry_age_confirmed'

export function hasAgeConfirmation(): boolean {
  return document.cookie.split(';').some((cookie) => cookie.trim() === `${AGE_COOKIE}=1`)
}

export function saveAgeConfirmation(): void {
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${AGE_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax${secure}`
}
