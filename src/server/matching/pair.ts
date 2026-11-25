export function normalizeMatchPair(userA: string, userB: string): [string, string] {
  if (userA === userB) throw new Error('A user cannot match themselves')
  return userA < userB ? [userA, userB] : [userB, userA]
}
