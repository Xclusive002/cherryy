ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS public_id uuid DEFAULT gen_random_uuid();
--> statement-breakpoint
UPDATE public.profiles SET public_id = gen_random_uuid() WHERE public_id IS NULL;
--> statement-breakpoint
ALTER TABLE public.profiles ALTER COLUMN public_id SET NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS profiles_public_id_unique ON public.profiles (public_id);
--> statement-breakpoint

CREATE TYPE public.reel_media_type AS ENUM ('photo', 'video');
--> statement-breakpoint
CREATE TYPE public.reel_notification_type AS ENUM ('like', 'comment');
--> statement-breakpoint

CREATE TABLE public.reel_uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  storage_key text NOT NULL UNIQUE,
  media_type public.reel_media_type NOT NULL,
  content_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX reel_uploads_user_created_idx ON public.reel_uploads (user_id, created_at);
--> statement-breakpoint
CREATE INDEX reel_uploads_expiry_idx ON public.reel_uploads (expires_at);
--> statement-breakpoint

CREATE TABLE public.reel_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  media_type public.reel_media_type NOT NULL,
  storage_key text NOT NULL,
  thumbnail_storage_key text,
  content_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
  duration_ms integer,
  caption varchar(300) NOT NULL DEFAULT '',
  content_policy_accepted_at timestamptz NOT NULL DEFAULT now(),
  moderation_status public.moderation_status NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (
    (media_type = 'photo' AND duration_ms IS NULL)
    OR (media_type = 'video' AND duration_ms BETWEEN 1 AND 40000)
  )
);
--> statement-breakpoint
CREATE INDEX reel_posts_feed_idx ON public.reel_posts (moderation_status, created_at DESC);
--> statement-breakpoint
CREATE INDEX reel_posts_creator_created_idx ON public.reel_posts (creator_id, created_at DESC);
--> statement-breakpoint

CREATE TABLE public.reel_likes (
  post_id uuid NOT NULL REFERENCES public.reel_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
--> statement-breakpoint
CREATE INDEX reel_likes_user_created_idx ON public.reel_likes (user_id, created_at);
--> statement-breakpoint

CREATE TABLE public.reel_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.reel_posts(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body varchar(500) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
--> statement-breakpoint
CREATE INDEX reel_comments_post_created_idx ON public.reel_comments (post_id, created_at);
--> statement-breakpoint
CREATE INDEX reel_comments_author_created_idx ON public.reel_comments (author_id, created_at);
--> statement-breakpoint

CREATE TABLE public.reel_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type public.reel_notification_type NOT NULL,
  post_id uuid REFERENCES public.reel_posts(id) ON DELETE SET NULL,
  comment_id uuid REFERENCES public.reel_comments(id) ON DELETE SET NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX reel_notifications_recipient_created_idx
  ON public.reel_notifications (recipient_id, created_at DESC);
--> statement-breakpoint
CREATE INDEX reel_notifications_unread_idx
  ON public.reel_notifications (recipient_id, created_at DESC) WHERE read_at IS NULL;
--> statement-breakpoint

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS reel_post_id uuid REFERENCES public.reel_posts(id) ON DELETE SET NULL;
--> statement-breakpoint

ALTER TABLE public.reel_uploads ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reel_posts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reel_likes ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reel_comments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.reel_notifications ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'reels',
  'reels',
  false,
  52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
