ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp with time zone;
--> statement-breakpoint
UPDATE public.profiles profile
SET "email_verified_at" = auth_user.email_confirmed_at
FROM auth.users auth_user
WHERE auth_user.id = profile.id
  AND auth_user.email_confirmed_at IS NOT NULL;