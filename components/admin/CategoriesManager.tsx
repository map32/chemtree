'use client'
import { useState } from 'react'
import { addCategory, deleteCategory, renameCategory, reorderCategories } from '@/app/actions'

type Category = { id: string; name: string }

export default function CategoriesManager({ initial }: { initial: Category[] }) {
  const [categories, setCategories] = useState<Category[]>(initial)
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [savingId, setSavingId] = useState<string | null>(null)
  const [reordering, setReordering] = useState(false)

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    setAdding(true)
    try {
      const res = await addCategory(name.trim())
      if (res?.success && res.category) {
        setCategories((s) => [...s, res.category])
        setName('')
      } else {
        alert(`Failed to add category: ${res?.error || 'Unknown'}`)
      }
    } catch (err) {
      console.error(err)
      alert('Error adding category')
    } finally {
      setAdding(false)
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this category?')) return
    setDeletingId(id)
    try {
      const res = await deleteCategory(id)
      if (res?.success) {
        setCategories((s) => s.filter((c) => c.id !== id))
      } else {
        alert(`Failed to delete: ${res?.error || 'Unknown'}`)
      }
    } catch (err) {
      console.error(err)
      alert('Error deleting category')
    } finally {
      setDeletingId(null)
    }
  }

  function startEdit(cat: Category) {
    setEditingId(cat.id)
    setEditName(cat.name)
  }

  function cancelEdit() {
    setEditingId(null)
    setEditName('')
  }

  async function handleRename(e: React.FormEvent, id: string) {
    e.preventDefault()
    const trimmed = editName.trim()
    if (!trimmed) return
    setSavingId(id)
    try {
      const res = await renameCategory(id, trimmed)
      if (res?.success) {
        setCategories((s) => s.map((c) => (c.id === id ? { ...c, name: trimmed } : c)))
        cancelEdit()
      } else {
        alert(`Failed to rename: ${res?.error || 'Unknown'}`)
      }
    } catch (err) {
      console.error(err)
      alert('Error renaming category')
    } finally {
      setSavingId(null)
    }
  }

  async function move(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= categories.length) return

    const previous = categories
    const next = [...categories]
    ;[next[index], next[target]] = [next[target], next[index]]

    setCategories(next)
    setReordering(true)
    try {
      const res = await reorderCategories(next.map((c) => c.id))
      if (!res?.success) {
        setCategories(previous)
        alert(`Failed to reorder: ${res?.error || 'Unknown'}`)
      }
    } catch (err) {
      console.error(err)
      setCategories(previous)
      alert('Error reordering categories')
    } finally {
      setReordering(false)
    }
  }

  return (
    <div className="max-w-3xl mx-auto py-8">
      <div className="bg-navy-900 p-4 rounded border border-navy-800">
        <h2 className="text-xl font-orbitron text-white mb-3">Edit Categories</h2>

        <form onSubmit={handleAdd} className="flex w-full gap-2 mb-4">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New category name"
            className="flex-1 bg-navy-800 border border-navy-700 w-0 px-3 py-2 rounded text-white"
          />
          <button
            className="bg-chem-yellow text-navy-950 px-4 flex-0 py-2 rounded disabled:opacity-50"
            disabled={adding}
          >
            {adding ? 'Adding...' : 'Add'}
          </button>
        </form>

        <ul className="space-y-2">
          {categories.map((cat, i) => (
            <li key={cat.id} className="flex items-center gap-3 bg-navy-950/40 p-3 rounded">
              <div className="flex flex-col">
                <button
                  onClick={() => move(i, -1)}
                  disabled={reordering || i === 0}
                  className="text-slate-400 hover:text-white text-xs leading-none disabled:opacity-30"
                  aria-label={`Move ${cat.name} up`}
                >
                  ▲
                </button>
                <button
                  onClick={() => move(i, 1)}
                  disabled={reordering || i === categories.length - 1}
                  className="text-slate-400 hover:text-white text-xs leading-none disabled:opacity-30"
                  aria-label={`Move ${cat.name} down`}
                >
                  ▼
                </button>
              </div>

              {editingId === cat.id ? (
                <form onSubmit={(e) => handleRename(e, cat.id)} className="flex flex-1 gap-2">
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && cancelEdit()}
                    autoFocus
                    className="flex-1 bg-navy-800 border border-navy-700 w-0 px-2 py-1 rounded text-white"
                  />
                  <button
                    className="text-chem-yellow hover:text-white text-sm disabled:opacity-50"
                    disabled={savingId === cat.id}
                  >
                    {savingId === cat.id ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={cancelEdit}
                    className="text-slate-400 hover:text-white text-sm"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <div className="flex-1 text-slate-200">{cat.name}</div>
                  <div className="flex gap-3">
                    <button
                      onClick={() => startEdit(cat)}
                      className="text-slate-400 hover:text-white text-sm"
                    >
                      Rename
                    </button>
                    <button
                      onClick={() => handleDelete(cat.id)}
                      className="text-red-400 hover:text-red-300 text-sm"
                      disabled={deletingId === cat.id}
                    >
                      {deletingId === cat.id ? 'Deleting...' : 'Delete'}
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>

      </div>
    </div>
  )
}
