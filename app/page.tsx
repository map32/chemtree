import { Suspense, use } from 'react'
import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { PostSkeleton } from '@/components/ui/Skeleton'
import { DeleteButton } from '@/components/blog/DeleteButton'
import { EditButton } from '@/components/blog/EditButton'

// Only what the cards show: skips the full post content
const LIST_COLUMNS = 'id, title, slug, excerpt, category, created_at, cover_image'

// 1. The Async List Component (Handles Fetching)
async function PostList({
  searchParams 
}: { 
  searchParams: Promise<{ category?: string, q?: string }> 
}) {
  // Await params here, not in the parent
  const { category, q } = await searchParams
  
  const supabase = await createClient()
  // 1. Check if Admin is logged in
  const { data: { user } } = await supabase.auth.getUser()
  const isAdmin = !!user // boolean: true if logged in
  // Start the query
  let query = supabase
    .from('posts')
    .select(LIST_COLUMNS)
    .eq('published', true)
    .order('created_at', { ascending: false })

  // Apply Filter if category exists
  if (category) {
    query = query.eq('category', category)
  }

  // Apply Filter if search query exists
  if (q) {
    query = supabase.from('posts').select(LIST_COLUMNS).textSearch('fts', '' + q, {
      type: 'plain',
      config: 'english',
    })
  }

  const { data: posts } = await query

  if (!posts || posts.length === 0) {
    return (
      <div className="text-slate-500 italic p-8 text-center bg-navy-900 rounded-lg border border-navy-800">
        No entries found {category ? `for ${category}` : ''} {q ? `for search term "${q}"` : ''}.
      </div>
    )
  }

  return (
    <div className="grid gap-6">
      {posts.map((post) => (
        <article 
          key={post.id} 
          className="bg-navy-900 border border-navy-800 p-6 rounded-lg hover:border-chem-yellow transition-colors group flex gap-6"
        >
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-4 mb-3 text-sm">
              <span className="bg-navy-950 text-chem-yellow px-2 py-1 rounded font-mono border border-navy-800">
                {post.category}
              </span>
              <span className="text-slate-400">
                {new Date(post.created_at).toLocaleDateString()}
              </span>
              {isAdmin && (
                <div className="ml-auto flex gap-2">
                  <EditButton postId={post.id} />
                  <DeleteButton postId={post.id} />
                </div>
              )}
            </div>

            {/* Note: Link points to root /[slug] now */}
            <Link href={`/${post.slug}`}>
              <h3 className="text-2xl font-bold text-white mb-3 group-hover:text-chem-yellow transition-colors font-orbitron">
                {post.title}
              </h3>
            </Link>

            <p className="text-slate-300 leading-relaxed mb-4 line-clamp-2">
              {post.excerpt}
            </p>

            <Link
              href={`/${post.slug}`}
              className="inline-block text-chem-yellow text-sm font-bold uppercase tracking-wider hover:underline"
            >
              Read Entry &rarr;
            </Link>
          </div>

          {post.cover_image && (
            <Link
              href={`/${post.slug}`}
              tabIndex={-1}
              aria-hidden="true"
              className="shrink-0 self-center w-28 h-28 sm:w-52 sm:h-40 md:w-64 md:h-48 rounded-md overflow-hidden border border-navy-800 bg-navy-950"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- Supabase URLs aren't in next/image remotePatterns */}
              <img
                src={post.cover_image}
                alt=""
                loading="lazy"
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
            </Link>
          )}
        </article>
      ))}
    </div>
  )
}

// === HEADER COMPONENT (Handles Category Display) ===
function PageHeader({ 
  searchParams 
}: { 
  searchParams: Promise<{ category?: string, q?: string }> 
}) {
  const { category, q } = use(searchParams)
  
  return (
    <div className="border-b border-navy-800 pb-4 mb-6">
      <h2 className="text-3xl font-orbitron text-white">
        {q ? `Search Results for "${q}"` : category ? `${category} Archive` : 'Recent Entries'}
      </h2>
    </div>
  )
}

// 1. Make the Page component async so we can await params for the key
export default async function HomePage({ 
  searchParams 
}: { 
  searchParams: Promise<{ category?: string, q?: string }> 
}) {
  // 2. Await the params immediately. 
  // This is instantaneous (just URL parsing) and won't block the page load.
  const { category } = await searchParams

  return (
    <div className="space-y-8">
      <Suspense fallback={
        <div className="border-b border-navy-800 pb-4 mb-6">
          <h2 className="text-3xl font-orbitron text-white">Loading...</h2>
        </div>
      }>
        <PageHeader searchParams={searchParams} />
      </Suspense>

      {/* 3. ADD THE KEY PROP HERE.
        When 'category' changes, React destroys the old component 
        and immediately renders the fallback.
      */}
      <Suspense 
        key={category || 'home'} 
        fallback={
          <div className="grid gap-6">
            <PostSkeleton />
            <PostSkeleton />
            <PostSkeleton />
          </div>
        }
      >
        <PostList searchParams={searchParams} />
      </Suspense>
    </div>
  )
}