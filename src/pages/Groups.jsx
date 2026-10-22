import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'

function defaultSchoolYear() {
  const now = new Date()
  const start = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1
  return `${start}-${start + 1}`
}

export default function Groups() {
  const { user } = useAuth()
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [name, setName] = useState('')
  const [grade, setGrade] = useState('')
  const [schoolYear, setSchoolYear] = useState(defaultSchoolYear())
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(null) // grupo en edición; null = crear

  useEffect(() => {
    if (!user) return
    supabase
      .from('groups')
      .select('*')
      .eq('teacher_id', user.id)
      .order('school_year', { ascending: false })
      .order('name')
      .then(({ data, error: err }) => {
        if (err) setError('No se pudieron cargar los grupos: ' + err.message)
        setGroups(data ?? [])
        setLoading(false)
      })
  }, [user])

  function openCreate() {
    setEditing(null)
    setName('')
    setGrade('')
    setSchoolYear(defaultSchoolYear())
    setError('')
    setShowForm(true)
  }

  function openEdit(g) {
    setEditing(g)
    setName(g.name)
    setGrade(String(g.grade ?? ''))
    setSchoolYear(g.school_year)
    setError('')
    setShowForm(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function closeForm() {
    setShowForm(false)
    setEditing(null)
    setName('')
    setGrade('')
  }

  async function handleDelete() {
    if (!window.confirm(
      `¿Eliminar el grupo «${editing.name}»?\n\nTambién se borrarán sus alumnos, materias y calificaciones. No se puede deshacer.`
    )) return
    setSaving(true)
    const { error: err } = await supabase.from('groups').delete().eq('id', editing.id)
    setSaving(false)
    if (err) {
      setError('No se pudo eliminar el grupo: ' + err.message)
      return
    }
    setGroups((prev) => prev.filter((g) => g.id !== editing.id))
    closeForm()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')
    if (!name.trim()) {
      setError('Escribe el nombre del grupo (ej. 3° A).')
      return
    }
    // grade es smallint en la BD: "3°" o "3ro" → 3
    const gradeNum = parseInt(grade.replace(/\D/g, ''), 10)
    if (!gradeNum) {
      setError('Escribe el grado como número (ej. 3).')
      return
    }
    const fields = { name: name.trim(), grade: gradeNum, school_year: schoolYear.trim() }
    setSaving(true)
    const query = editing
      ? supabase.from('groups').update(fields).eq('id', editing.id)
      : supabase.from('groups').insert({ teacher_id: user.id, ...fields })
    const { data, error: err } = await query.select().single()
    setSaving(false)
    if (err) {
      setError(`No se pudo ${editing ? 'guardar' : 'crear'} el grupo: ` + err.message)
      return
    }
    setGroups((prev) => (editing ? prev.map((g) => (g.id === data.id ? data : g)) : [data, ...prev]))
    closeForm()
  }

  return (
    <>
      <h1 className="page-title">Grupos</h1>

      {error && <div className="alert alert-error">{error}</div>}

      {!showForm && (
        <button className="btn btn-orange btn-block" style={{ marginBottom: 14 }} onClick={openCreate}>
          ＋ Nuevo grupo
        </button>
      )}

      {showForm && (
        <form className="card" onSubmit={handleSubmit}>
          <h2>{editing ? 'Editar grupo' : 'Nuevo grupo'}</h2>
          <div className="field">
            <label htmlFor="g-name">Nombre del grupo</label>
            <input
              id="g-name"
              className="input"
              placeholder="Ej. 3° A Secundaria"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </div>
          <div className="row">
            <div className="field grow">
              <label htmlFor="g-grade">Grado</label>
              <input
                id="g-grade"
                className="input"
                placeholder="Ej. 3"
                inputMode="numeric"
                value={grade}
                onChange={(e) => setGrade(e.target.value)}
              />
            </div>
            <div className="field grow">
              <label htmlFor="g-year">Ciclo escolar</label>
              <input
                id="g-year"
                className="input"
                placeholder="2025-2026"
                value={schoolYear}
                onChange={(e) => setSchoolYear(e.target.value)}
              />
            </div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-ghost grow" onClick={closeForm}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-orange grow" disabled={saving}>
              {saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear grupo'}
            </button>
          </div>
          {editing && (
            <button
              type="button"
              className="btn btn-ghost btn-block btn-sm"
              style={{ color: 'var(--red)', marginTop: 10 }}
              onClick={handleDelete}
              disabled={saving}
            >
              🗑 Eliminar grupo
            </button>
          )}
        </form>
      )}

      {loading ? (
        <div className="center"><span className="spinner" /></div>
      ) : groups.length === 0 && !showForm ? (
        <div className="card empty-state">
          <span className="icon" aria-hidden="true">👥</span>
          Aún no tienes grupos. Crea el primero con el botón de arriba.
        </div>
      ) : (
        groups.map((g) => (
          <div key={g.id} className="group-card">
            <Link to={`/grupos/${g.id}`} className="group-link">
              <span className="badge">{g.grade || g.name?.[0] || 'G'}</span>
              <span className="info">
                <b>{g.name}</b>
                <span className="muted">Ciclo {g.school_year}</span>
              </span>
              <span className="arrow" aria-hidden="true">›</span>
            </Link>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={`Editar ${g.name}`}
              onClick={() => openEdit(g)}
            >
              ✏️
            </button>
          </div>
        ))
      )}
    </>
  )
}
