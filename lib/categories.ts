import { createClient } from '@/lib/supabase/server'

export type Category = { id: string; name: string }

export async function getCategories(): Promise<Category[]> {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('categories')
    .select('id, name')
    .order('position', { ascending: true })
    .order('name', { ascending: true })

  if (error) throw error
  return data ?? []
}
