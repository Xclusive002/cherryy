export function containsUnsafeContactDetails(body: string): boolean {
  const hasLink =
    /(?:https?:\/\/|www\.)\S+/i.test(body) ||
    /(?:^|[\s([{])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}\b/i.test(body)
  const hasPhone = /(?:\+?\d[\s().-]*){7,}/.test(body)
  return hasLink || hasPhone
}
