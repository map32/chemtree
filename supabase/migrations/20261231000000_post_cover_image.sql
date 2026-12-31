-- First image in a post, shown as a thumbnail in the post list.
-- New and edited posts get it from createPost/editPost in app/actions.ts.
alter table public.posts add column if not exists cover_image text;

-- Backfill existing posts from the first image node in their editor JSON
update public.posts
set cover_image = jsonb_path_query_first(
  content::jsonb,
  'strict $.** ? (@.type == "image").attrs.src'
) #>> '{}'
where cover_image is null and content is not null;
