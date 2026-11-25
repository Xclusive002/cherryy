import { z } from 'zod'

export const userStatusSchema = z.enum(['pending', 'active', 'paused', 'banned', 'deleted'])
export const distanceUnitSchema = z.enum(['km', 'mi'])
export const intentSchema = z.enum(['tonight', 'this_week', 'flexible', 'ongoing_casual'])
export const visibilitySchema = z.enum(['everyone', 'liked_only', 'hidden'])
export const moderationStatusSchema = z.enum(['pending', 'approved', 'rejected'])
export const swipeActionSchema = z.enum(['like', 'pass', 'super'])
export const reportReasonSchema = z.enum([
  'underage',
  'harassment',
  'fake_profile',
  'scam',
  'explicit_content',
  'other',
])
export const reportStatusSchema = z.enum(['open', 'actioned', 'dismissed'])

export type UserStatus = z.infer<typeof userStatusSchema>
export type DistanceUnit = z.infer<typeof distanceUnitSchema>
export type Intent = z.infer<typeof intentSchema>
export type Visibility = z.infer<typeof visibilitySchema>
export type ModerationStatus = z.infer<typeof moderationStatusSchema>
export type SwipeAction = z.infer<typeof swipeActionSchema>
export type ReportReason = z.infer<typeof reportReasonSchema>
export type ReportStatus = z.infer<typeof reportStatusSchema>
