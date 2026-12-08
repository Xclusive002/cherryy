CREATE SCHEMA cherryy_archive;
--> statement-breakpoint
REVOKE ALL ON SCHEMA cherryy_archive FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint

CREATE TABLE cherryy_archive.report_reel_links (
  report_id uuid PRIMARY KEY,
  reel_post_id uuid NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO cherryy_archive.report_reel_links (report_id, reel_post_id)
SELECT id, reel_post_id
FROM public.reports
WHERE reel_post_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE cherryy_archive.report_reel_links ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON cherryy_archive.report_reel_links FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint

ALTER TABLE public.reports DROP COLUMN reel_post_id;
--> statement-breakpoint
ALTER TABLE public.profiles DROP COLUMN public_id;
--> statement-breakpoint

ALTER TABLE public.reel_uploads SET SCHEMA cherryy_archive;
--> statement-breakpoint
ALTER TABLE public.reel_posts SET SCHEMA cherryy_archive;
--> statement-breakpoint
ALTER TABLE public.reel_likes SET SCHEMA cherryy_archive;
--> statement-breakpoint
ALTER TABLE public.reel_comments SET SCHEMA cherryy_archive;
--> statement-breakpoint
ALTER TABLE public.reel_notifications SET SCHEMA cherryy_archive;
--> statement-breakpoint
ALTER TYPE public.reel_media_type SET SCHEMA cherryy_archive;
--> statement-breakpoint
ALTER TYPE public.reel_notification_type SET SCHEMA cherryy_archive;
--> statement-breakpoint

REVOKE ALL ON ALL TABLES IN SCHEMA cherryy_archive FROM PUBLIC, anon, authenticated, service_role;
