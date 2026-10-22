import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { evaluationSheets, guessSheet, fillEvaluationSheet } from '../lib/schoolExcel'

// ExcelJS se carga bajo demanda: solo hace falta al exportar
const loadExcelJS = () => import('exceljs').then((m) => m.default ?? m)

function download(buffer, fileName) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function SchoolExcelExport({ subject, trimester }) {
  const fileInputRef = useRef(null)
  const [file, setFile] = useState(null) // { name, buffer }
  const [sheets, setSheets] = useState([])
  const [sheetName, setSheetName] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  // Al cambiar de materia con el archivo ya cargado, la hoja se vuelve a
  // elegir: si no, se llenaría la hoja de la materia anterior
  useEffect(() => {
    setSheetName(guessSheet(sheets, subject))
    setMessage(null)
  }, [subject?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const selected = sheets.find((s) => s.name === sheetName)

  async function handleFile(e) {
    const picked = e.target.files?.[0]
    e.target.value = '' // permite volver a elegir el mismo archivo
    if (!picked) return
    setMessage(null)
    setBusy(true)
    try {
      const ExcelJS = await loadExcelJS()
      const buffer = await picked.arrayBuffer()
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(buffer)
      const found = evaluationSheets(workbook)
      if (found.length === 0) {
        setMessage({ type: 'error', text: 'El archivo no tiene hojas con el formato de evaluación (N/P, NOMBRE DEL ALUMNO, Examen…).' })
        setFile(null)
      } else {
        setFile({ name: picked.name, buffer })
        setSheets(found)
        setSheetName(guessSheet(found, subject))
      }
    } catch (err) {
      setMessage({ type: 'error', text: 'No se pudo leer el archivo: ' + err.message })
    }
    setBusy(false)
  }

  async function generate() {
    setMessage(null)
    setBusy(true)
    try {
      const { data: components, error: cErr } = await supabase
        .from('evaluation_components')
        .select('*')
        .eq('subject_id', subject.id)
        .eq('trimester', trimester)
        .order('sort_order')
      if (cErr) throw cErr
      if (components.length === 0) {
        throw new Error(`«${subject.name}» no tiene componentes en el ${trimester}° trimestre.`)
      }

      const componentIds = components.map((c) => c.id)
      const [{ data: activities, error: aErr }, { data: students, error: sErr }] = await Promise.all([
        supabase.from('activities').select('*').in('component_id', componentIds).order('sort_order'),
        supabase
          .from('students')
          .select('id, full_name, list_number, active')
          .eq('group_id', subject.group_id)
          .order('list_number'),
      ])
      if (aErr || sErr) throw aErr || sErr

      const activityIds = activities.map((a) => a.id)
      const { data: grades, error: gErr } = activityIds.length
        ? await supabase.from('student_grades').select('*').in('activity_id', activityIds)
        : { data: [] }
      if (gErr) throw gErr

      // Actividades por tipo, en el orden de los componentes y luego de cada actividad
      const activitiesByKind = {}
      for (const c of components) {
        const list = activities.filter((a) => a.component_id === c.id)
        activitiesByKind[c.kind] = [...(activitiesByKind[c.kind] ?? []), ...list]
      }
      const gradeMap = new Map(grades.map((g) => [`${g.student_id}:${g.activity_id}`, g]))

      const ExcelJS = await loadExcelJS()
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(file.buffer)
      const report = fillEvaluationSheet(workbook, sheetName, {
        students: students.filter((s) => s.active !== false),
        activitiesByKind,
        gradeOf: (studentId, activityId) => gradeMap.get(`${studentId}:${activityId}`),
      })
      download(await workbook.xlsx.writeBuffer(), file.name)

      const notes = [`Hoja «${sheetName}» lista: ${report.matched} alumno(s) y ${report.evidences} evidencia(s).`]
      if (report.truncated) notes.push(`⚠ Esta hoja solo admite ${report.maxEvidences} evidencias; ${report.truncated} actividad(es) simples no se incluyeron.`)
      if (activitiesByKind.extra?.length) notes.push('Las actividades de tipo «Extra» no tienen columna en el archivo y no se incluyeron.')
      if (report.unmatched.length) notes.push(`⚠ No se encontraron en el archivo: ${report.unmatched.join(', ')}.`)
      if (report.unmatchedRows.length) {
        const who = report.unmatchedRows.length > 8 ? `${report.unmatchedRows.length} alumnos` : report.unmatchedRows.join(', ')
        notes.push(`Sin datos en KardexPro (se dejaron como estaban): ${who}.`)
      }
      setMessage({ type: report.unmatched.length || report.truncated ? 'info' : 'success', text: notes.join(' ') })
    } catch (err) {
      setMessage({ type: 'error', text: 'No se pudo generar el Excel: ' + err.message })
    }
    setBusy(false)
  }

  return (
    <div className="card">
      <h2>Excel de la escuela · {trimester}° trimestre</h2>

      {message && (
        <div
          className={`alert ${message.type === 'success' ? 'alert-success' : message.type === 'info' ? 'alert-info' : 'alert-error'}`}
          onClick={() => setMessage(null)}
        >
          {message.text}
        </div>
      )}

      <p className="muted" style={{ marginBottom: 10 }}>
        Elige el archivo de evaluación de la escuela (Ev._BACH_…xlsx). Se descarga una copia con la hoja de
        «{subject.name}» llena: evidencias, examen e integradora. El resto del archivo no cambia.
      </p>

      <input ref={fileInputRef} type="file" accept=".xlsx" onChange={handleFile} hidden />
      <button className="btn btn-ghost btn-block" type="button" onClick={() => fileInputRef.current?.click()} disabled={busy}>
        📄 {file ? `Cambiar archivo (${file.name})` : 'Elegir archivo de la escuela'}
      </button>

      {file && (
        <>
          <div className="field" style={{ marginTop: 10 }}>
            <label htmlFor="xl-sheet">Hoja de la materia</label>
            <select id="xl-sheet" className="input" value={sheetName} onChange={(e) => setSheetName(e.target.value)}>
              <option value="">— Elige la hoja —</option>
              {sheets.map((s) => (
                <option key={s.name} value={s.name}>{s.name} · {s.title} ({s.maxEvidences} evidencias)</option>
              ))}
            </select>
          </div>
          {selected?.period && selected.period !== trimester && (
            <div className="alert alert-error">
              ⚠ Este archivo es de la evaluación {selected.period} y estás en el {trimester}° trimestre.
              Cambia el trimestre arriba o elige el archivo correcto.
            </div>
          )}
          {selected?.captured > 0 && (
            <div className="alert alert-info">
              ⚠ Esta hoja ya tiene calificaciones capturadas en {selected.captured} alumno(s). En los
              alumnos que estén en KardexPro se reemplazarán con lo que hay en la app (lo que no hayas
              capturado aquí quedará vacío). Tu archivo original no se modifica: se descarga una copia.
            </div>
          )}
          <button
            className="btn btn-orange btn-block"
            onClick={generate}
            disabled={busy || !sheetName || (selected?.period && selected.period !== trimester)}
          >
            {busy ? 'Generando…' : '⬇ Descargar Excel lleno'}
          </button>
        </>
      )}
    </div>
  )
}
