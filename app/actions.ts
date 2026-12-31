'use server'
import { createClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import sharp from 'sharp'
import heicConvert from "heic-convert";
import { randomUUID } from 'crypto'

// HELPER: Recursively extract text from TipTap JSON
function generateExcerpt(node: any): string {
  if (typeof node !== 'object' || !node) return ''
  
  // Found a text node? Return it.
  if (node.type === 'text' && node.text) {
    return node.text
  }
  
  // If it has children (content), map through them and join with spaces
  if (node.content && Array.isArray(node.content)) {
    return node.content.map(generateExcerpt).join(' ')
  }
  
  return ''
}

// HELPER: All image URLs in TipTap JSON, in document order
function extractImageUrls(node: any): string[] {
  if (!node) return []
  const urls: string[] = []
  if (node.type === 'image' && node.attrs?.src) urls.push(node.attrs.src)
  if (Array.isArray(node.content)) urls.push(...node.content.flatMap(extractImageUrls))
  return urls
}

export async function createPost(formData: FormData) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')
  const contentJson = JSON.parse(formData.get('content') as string)
  console.log("contentjson:", JSON.stringify(contentJson));
  const title = formData.get('title') as string
  const category = formData.get('category') as string
  const rawText = generateExcerpt(contentJson)
  const excerpt = rawText.slice(0, 160).trim() + (rawText.length > 160 ? '...' : '') || 'View details...'

  const slug = title.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '-')

  const { error } = await supabase.from('posts').insert({
    title,
    slug,
    excerpt,
    category,
    cover_image: extractImageUrls(contentJson)[0] ?? null,
    content: contentJson,
    author_id: user.id,
    published: true
  })

  if (error) {
    console.error(error)
    // Return failure object
    return { success: false, error: error.message }
  }

  // Return success object (Don't redirect here!)
  return { success: true, slug }
}

// 2. IMAGE UPLOAD (For TipTap)

const HEVC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx"]);

function isHeic(buf: Buffer) {
  if (buf.length < 16 || buf.toString("ascii", 4, 8) !== "ftyp") return false;
  const boxSize = Math.min(buf.readUInt32BE(0), buf.length);
  const brands = [buf.toString("ascii", 8, 12)];
  for (let i = 16; i + 4 <= boxSize; i += 4) brands.push(buf.toString("ascii", i, i + 4));
  if (brands.includes("avif") || brands.includes("avis")) return false; // sharp handles AVIF
  return brands.some((b) => HEVC_BRANDS.has(b));
}

const MAX_BYTES = 20 * 1024 * 1024;
const BUCKET = "blog-assets";

// Originals land here; processImage converts them and deletes the original
const incomingPrefix = (userId: string) => `incoming/${userId}/`;

type ImageKind = "uploads" | "avatars";
const MAX_WIDTH: Record<ImageKind, number> = { uploads: 2000, avatars: 800 };

export type UploadResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

export type SignedUploadResult =
  | { ok: true; path: string; token: string }
  | { ok: false; error: string };

// Errors whose message is safe to show the user
class UploadError extends Error {}

// Step 1: the browser uploads straight to Supabase with this signed URL,
// bypassing Vercel's 4.5 MB request body limit on functions
export async function createImageUploadUrl(): Promise<SignedUploadResult> {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: "You must be signed in to upload images." };

    const path = `${incomingPrefix(user.id)}${randomUUID()}`;
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) {
      console.error("createSignedUploadUrl failed:", error);
      return { ok: false, error: "Could not start the upload. Please try again." };
    }
    return { ok: true, path: data.path, token: data.token };
  } catch (err) {
    console.error("createImageUploadUrl failed:", err);
    return { ok: false, error: "Upload failed. Please try again." };
  }
}

// Step 2: convert the uploaded original to WebP and store it under uploads/ or avatars/
export async function processImage(path: string, kind: ImageKind): Promise<UploadResult> {
  const supabase = await createClient();
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { ok: false, error: "You must be signed in to upload images." };
    if (!(kind in MAX_WIDTH)) throw new UploadError("Invalid upload.");
    // Only let users process files they uploaded themselves
    if (!path.startsWith(incomingPrefix(user.id)) || path.includes("..")) {
      throw new UploadError("Invalid upload.");
    }

    const { data: blob, error: downloadError } = await supabase.storage.from(BUCKET).download(path);
    if (downloadError || !blob) {
      console.error("Supabase download failed:", downloadError);
      throw new UploadError("Could not read the uploaded image. Please try again.");
    }
    // The signed upload doesn't enforce size, so check it here
    if (blob.size === 0) throw new UploadError("That file is empty.");
    if (blob.size > MAX_BYTES) throw new UploadError("Image is too large (max 20 MB).");

    let input = Buffer.from(await blob.arrayBuffer());

    if (isHeic(input)) {
      const converted = await heicConvert({
        //@ts-expect-error
        buffer: input as unknown as Buffer,
        format: "JPEG",
        quality: 0.92,
      });
      input = Buffer.from(converted);
    }

    let output: Buffer;
    try {
      output = await sharp(input, { animated: true })
        .rotate() // apply EXIF orientation before metadata is stripped
        .resize({ width: MAX_WIDTH[kind], withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
    } catch {
      throw new UploadError("Unsupported or corrupted image format.");
    }

    const fileName = `${kind}/${randomUUID()}.webp`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(fileName, output, { contentType: "image/webp" });
    if (error) {
      console.error("Supabase upload failed:", error);
      throw new UploadError("Could not save the image. Please try again.");
    }

    const url = supabase.storage.from(BUCKET).getPublicUrl(fileName).data.publicUrl;
    return { ok: true, url };
  } catch (err) {
    if (err instanceof UploadError) return { ok: false, error: err.message };
    console.error("processImage failed:", err);
    return { ok: false, error: "Upload failed. Please try again." };
  } finally {
    if (path.startsWith("incoming/")) {
      const { error } = await supabase.storage.from(BUCKET).remove([path]);
      if (error) console.error("Could not delete original upload:", path, error);
    }
  }
}

export async function editPost(postId: string, formData: FormData) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  const contentJson = JSON.parse(formData.get('content') as string)
  const title = formData.get('title') as string
  const category = formData.get('category') as string
  const rawText = generateExcerpt(contentJson)
  const excerpt = rawText.slice(0, 160).trim() + (rawText.length > 160 ? '...' : '') || 'View details...'
  const slug = title.toLowerCase().trim().replace(/[^\w\s-]/g, '').replace(/[\s_-]+/g, '-')

  // Fetch old content to diff images
  const { data: existing } = await supabase
    .from('posts')
    .select('content')
    .eq('id', postId)
    .single()

  const oldUrls = extractImageUrls(existing?.content)
  const newUrls = extractImageUrls(contentJson)
  const removed = oldUrls.filter(url => !newUrls.includes(url))

  const BUCKET_NAME = 'blog-assets'
  const pathsToDelete = removed
    .map(url => {
      const parts = url.split(`/public/${BUCKET_NAME}/`)
      return parts.length > 1 ? parts[1] : null
    })
    .filter(Boolean) as string[]

  if (pathsToDelete.length > 0) {
    const { error: storageError } = await supabase.storage.from(BUCKET_NAME).remove(pathsToDelete)
    if (storageError) console.error('Storage Delete Error:', storageError)
  }

  const { error } = await supabase
    .from('posts')
    .update({ title, slug, excerpt, category, cover_image: newUrls[0] ?? null, content: contentJson })
    .eq('id', postId)

  if (error) {
    console.error('Edit Post Error:', error)
    return { success: false, error: error.message }
  }

  revalidatePath(`/posts/${slug}`)
  return { success: true, slug }
}

export async function deletePost(postId: string) {
  const supabase = await createClient()
  
  // 1. Check Auth
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  // 2. Fetch the post to get the JSON content BEFORE deleting it
  const { data: post, error: fetchError } = await supabase
    .from('posts')
    .select('content')
    .eq('id', postId)
    .single()

  if (fetchError) {
    console.error('Fetch Error:', fetchError)
    return { success: false, error: fetchError.message }
  }

  // 3. Extract image URLs from the JSON tree
  const imageUrls: string[] = []
  
  // Recursive helper function to find all image nodes
  function extractImageUrls(node: any) {
    if (node.type === 'image' && node.attrs?.src) {
      imageUrls.push(node.attrs.src)
    }
    if (Array.isArray(node.content)) {
      node.content.forEach(extractImageUrls)
    }
  }

  if (post?.content) {
    extractImageUrls(post.content)
  }

  // 4. Parse the file paths and delete from Supabase Storage
  // Change 'blog-assets' if your bucket name is different
  const BUCKET_NAME = 'blog-assets' 
  
  // Extract just the path (e.g., "uploads/123.jpeg") from the full URL
  const pathsToDelete = imageUrls
    .map(url => {
      const parts = url.split(`/public/${BUCKET_NAME}/`)
      return parts.length > 1 ? parts[1] : null
    })
    .filter(Boolean) as string[]

  if (pathsToDelete.length > 0) {
    const { error: storageError } = await supabase
      .storage
      .from(BUCKET_NAME)
      .remove(pathsToDelete)

    if (storageError) {
      // We log the error but don't return yet; we still want to delete the post itself
      console.error('Storage Delete Error:', storageError) 
    }
  }

  // 5. Delete the post
  const { error: deleteError } = await supabase
    .from('posts')
    .delete()
    .eq('id', postId)

  if (deleteError) {
    console.error('Delete Error:', deleteError)
    return { success: false, error: deleteError.message }
  }

  // 6. Clear Cache so the UI updates immediately
  revalidatePath('/admin/categories')
  revalidatePath('/') 
  
  return { success: true }
}

export async function getCategories() {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('categories')
    .select('id, name')
    .order('position', { ascending: true })
    .order('name', { ascending: true })
  if (error) {console.log(error); throw new Error(error.message)}
  return data ?? []
}

export async function addCategory(name: string) {
  const supabase = await createClient()

  // New categories go to the end of the list
  const { data: last } = await supabase
    .from('categories')
    .select('position')
    .order('position', { ascending: false })
    .limit(1)
    .maybeSingle()
  const position = (last?.position ?? -1) + 1

  // Request the inserted row back with .select().single()
  const { data, error } = await supabase
    .from('categories')
    .insert({ name, position })
    .select('id, name')
    .single()

  if (error) {
    console.error('Add Category Error:', error)
    return { success: false, error: error.message }
  }

  // Revalidate pages that depend on categories so they update immediately
  revalidatePath('/admin/categories')
  revalidatePath('/')

  return { success: true, category: data }
}

export async function deleteCategory(categoryId: string) {
  const supabase = await createClient()
  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('id', categoryId)
  if (error) {
    console.error('Delete Category Error:', error)
    return { success: false, error: error.message }
  }

  // Revalidate pages that depend on categories so they update immediately
  revalidatePath('/admin/categories')
  revalidatePath('/')

  return { success: true }
}

// Posts reference categories by name, so renaming must move the posts too
export async function renameCategory(categoryId: string, newName: string) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Unauthorized' }

  const name = newName.trim()
  if (!name) return { success: false, error: 'Name cannot be empty' }

  const { data: current, error: fetchError } = await supabase
    .from('categories')
    .select('id, name')
    .eq('id', categoryId)
    .single()
  if (fetchError || !current) {
    return { success: false, error: fetchError?.message ?? 'Category not found' }
  }

  const oldName = current.name as string
  if (oldName === name) return { success: true, category: current }

  // Refuse to silently merge into an existing category
  const { data: clash } = await supabase
    .from('categories')
    .select('id')
    .eq('name', name)
    .neq('id', categoryId)
    .maybeSingle()
  if (clash) return { success: false, error: `A category named "${name}" already exists` }

  const { data: updated, error: renameError } = await supabase
    .from('categories')
    .update({ name })
    .eq('id', categoryId)
    .select('id, name')
    .single()
  if (renameError || !updated) {
    console.error('Rename Category Error:', renameError)
    return { success: false, error: renameError?.message ?? 'Rename failed' }
  }

  const { error: postsError } = await supabase
    .from('posts')
    .update({ category: name })
    .eq('category', oldName)
  if (postsError) {
    console.error('Rename Category (posts) Error:', postsError)
    // Put the old name back so posts and categories stay in sync
    await supabase.from('categories').update({ name: oldName }).eq('id', categoryId)
    return { success: false, error: postsError.message }
  }

  revalidatePath('/admin/categories')
  revalidatePath('/', 'layout')

  return { success: true, category: updated }
}

// orderedIds is the full list of category ids in their new order
export async function reorderCategories(orderedIds: string[]) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { success: false, error: 'Unauthorized' }

  const results = await Promise.all(
    orderedIds.map((id, position) =>
      supabase.from('categories').update({ position }).eq('id', id)
    )
  )
  const failed = results.find((r) => r.error)
  if (failed?.error) {
    console.error('Reorder Categories Error:', failed.error)
    return { success: false, error: failed.error.message }
  }

  revalidatePath('/admin/categories')
  revalidatePath('/', 'layout')

  return { success: true }
}


// 2. IMAGE UPLOAD (For TipTap)
export async function uploadProfile(formData: FormData) {
  const supabase = await createClient()
  const file = formData.get('file') as File
  const fileExt = file.name.split('.').pop()
  const fileName = `profile.${fileExt}`

  const { error } = await supabase.storage
    .from('blog-assets')
    .upload(fileName, file, {
      contentType: file.type,
      upsert: true, // This will overwrite the existing profile picture
    })

  if (error) throw new Error(error.message)

  const { data } = supabase.storage
    .from('blog-assets')
    .getPublicUrl(fileName)

  return data.publicUrl
}

export async function updateProfile(formData: FormData) {
  const supabase = await createClient()
  
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Unauthorized')

  const name = formData.get('name') as string
  const introText = formData.get('introText') as string
  // The avatar is uploaded from the browser (see lib/uploadImage.ts); only its URL arrives here
  const avatarUrl = formData.get('avatarUrl') as string

  const { error: dbError } = await supabase
    .from('profiles')
    .upsert({
      id: user.id,
      name,
      intro_text: introText,
      avatar_url: avatarUrl,
      updated_at: new Date().toISOString(),
    })

  if (dbError) {
    // This will print to your VS Code / command line terminal, NOT the browser console
    console.error("🔥 SUPABASE DB ERROR 🔥")
    console.error("Message:", dbError.message)
    console.error("Details:", dbError.details)
    console.error("Hint:", dbError.hint)
    console.error("Code:", dbError.code)
    
    // Pass the actual message to the frontend if you want, or just throw it
    throw new Error(`Database Error: ${dbError.message}`)
  }

  // 3. Clear cache and redirect
  revalidatePath('/about')
  redirect('/about')
}