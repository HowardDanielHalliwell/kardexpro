// Rellena el archivo de evaluación de la escuela (Ev._BACH_…xlsx) con las
// calificaciones de una materia y trimestre de KardexPro.
//
// Cada materia tiene su propia hoja con este formato:
//   G6         nombre de la materia
//   fila 3     desde Q: nombre de cada evidencia, y luego la columna
//              "CALIFICACIÓN" con su promedio (AC en 1°: 12 evidencias;
//              AE en 3°: 14 evidencias)
//   filas 12+  C alumno · D examen · F ev. simples (= promedio) ·
//              H integradora · evidencias; E, G, I, J, K son fórmulas
//   la lista termina en la fila "PROMEDIO GRUPAL" (columna D)
//
// Solo se escriben las celdas de captura y la fórmula del promedio: el
// formato, las demás fórmulas y la hoja resumen del archivo quedan intactos.

const FIRST_ROW = 12
const ROW_LIMIT = 150
const HEADER_ROW = 3
const COL = { name: 3, exam: 4, simples: 6, integradora: 8, firstEvidence: 17 } // C, D, F, H, Q

const normalize = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const tokenKey = (s) => normalize(s).split(' ').filter(Boolean).sort().join(' ')
const round2 = (n) => Math.round(n * 100) / 100

// Texto de una celda de ExcelJS, sea valor, fórmula (resultado guardado) o texto enriquecido
function cellText(cell) {
  const v = cell.value
  if (v == null) return ''
  if (typeof v === 'object') {
    if ('result' in v) return v.result == null ? '' : String(v.result)
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('')
    if ('text' in v) return String(v.text)
    return ''
  }
  return String(v)
}

function colLetter(n) {
  let s = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

// Columna del promedio de evidencias: la de "CALIFICACIÓN" en la fila 3
function averageColumn(ws) {
  for (let c = COL.firstEvidence; c < COL.firstEvidence + 30; c++) {
    if (normalize(cellText(ws.getCell(HEADER_ROW, c))).startsWith('CALIFICACION')) return c
  }
  return null
}

// Alumnos que ya tienen algo capturado (examen, integradora o evidencias):
// exportar sobre la hoja reemplaza esos datos
function capturedRows(ws, avgCol) {
  return studentRows(ws).filter(({ row }) => {
    const cols = [COL.exam, COL.integradora]
    for (let c = COL.firstEvidence; c < avgCol; c++) cols.push(c)
    return cols.some((c) => cellText(ws.getCell(row, c)).trim() !== '')
  }).length
}

// Hojas con formato de materia (descarta la de hábitos y la hoja resumen)
export function evaluationSheets(workbook) {
  return workbook.worksheets
    .filter((ws) => normalize(cellText(ws.getCell(10, COL.name))) === 'NOMBRE DEL ALUMNO' && averageColumn(ws))
    .map((ws) => {
      const avgCol = averageColumn(ws)
      // B6: "1ra. EVALUACIÓN DEL …" (bachillerato) / "Evaluación del 1er. Trimestre" (secundaria)
      const period = Number(cellText(ws.getCell('B6')).match(/\d/)?.[0]) || null
      return {
        name: ws.name,
        title: cellText(ws.getCell('G6')).trim(),
        maxEvidences: avgCol - COL.firstEvidence,
        captured: capturedRows(ws, avgCol),
        period,
      }
    })
}

// Raíces de las palabras significativas: "Filosofía" y "PENSAMIENTO FILOSÓFICO"
// comparten "FILOSO". Las palabras genéricas no cuentan ("Formación Católica"
// no debe empatar con "FORMACIÓN HUMANA").
const GENERIC_STEMS = new Set(['FORMAC', 'EDUCAC', 'DESARR'])
const stems = (s) =>
  new Set(
    normalize(s)
      .split(' ')
      .filter((w) => w.length >= 5)
      .map((w) => w.slice(0, 6))
      .filter((w) => !GENERIC_STEMS.has(w))
  )

// Hoja que corresponde a la materia: nombre igual (G6), código corto igual
// (nombre de hoja) o, si es única, la que comparte más palabras con el nombre
export function guessSheet(sheets, subject) {
  if (!subject) return ''
  const byTitle = sheets.find((s) => normalize(s.title) === normalize(subject.name))
  if (byTitle) return byTitle.name
  const code = normalize(subject.short_code)
  const byCode = sheets.find((s) => code && normalize(s.name) === code)
  if (byCode) return byCode.name

  const wanted = stems(subject.name)
  const scored = sheets
    .map((s) => ({ name: s.name, score: [...stems(s.title)].filter((w) => wanted.has(w)).length }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
  if (scored.length === 0 || (scored.length > 1 && scored[0].score === scored[1].score)) return ''
  return scored[0].name
}

function studentRows(ws) {
  const rows = []
  for (let r = FIRST_ROW; r < FIRST_ROW + ROW_LIMIT; r++) {
    if (normalize(cellText(ws.getCell(r, COL.exam))).startsWith('PROMEDIO')) break
    const name = cellText(ws.getCell(r, COL.name)).trim()
    if (name) rows.push({ row: r, name })
  }
  return rows
}

// Empareja alumnos de la app con filas del archivo: nombre exacto, mismas
// palabras en otro orden, o (si es único) un nombre contenido en el otro.
function matchStudents(rows, students) {
  const byRow = new Map()
  const free = new Set(rows.map((r) => r.row))
  const unmatched = []
  const tokens = (s) => new Set(normalize(s).split(' ').filter(Boolean))
  const contains = (a, b) => [...b].every((t) => a.has(t))

  for (const st of students) {
    let found = rows.find((r) => free.has(r.row) && normalize(r.name) === normalize(st.full_name))
    found ??= rows.find((r) => free.has(r.row) && tokenKey(r.name) === tokenKey(st.full_name))
    if (!found) {
      const st_ = tokens(st.full_name)
      const candidates = rows.filter((r) => {
        if (!free.has(r.row)) return false
        const rt = tokens(r.name)
        return Math.min(rt.size, st_.size) >= 2 && (contains(rt, st_) || contains(st_, rt))
      })
      if (candidates.length === 1) found = candidates[0]
    }
    if (found) {
      byRow.set(found.row, st)
      free.delete(found.row)
    } else {
      unmatched.push(st.full_name)
    }
  }
  return { byRow, unmatched, unmatchedRows: rows.filter((r) => free.has(r.row)).map((r) => r.name) }
}

// Calificación 0-10 de una actividad: sin calificar = vacío, "Falta" = 0
export function activityScore(activity, grade) {
  if (!grade) return null
  if (grade.score != null) {
    const max = Number(activity.max_score) || 10
    return round2((Number(grade.score) / max) * 10)
  }
  return grade.status === 'missing' ? 0 : null
}

function averageScore(activities, gradeOf, studentId) {
  const values = activities
    .map((a) => activityScore(a, gradeOf(studentId, a.id)))
    .filter((v) => v != null)
  if (values.length === 0) return null
  return round2(values.reduce((s, v) => s + v, 0) / values.length)
}

/**
 * Llena la hoja `sheetName` del libro.
 * @param activitiesByKind { exam: [], simple: [], integradora: [] } actividades ya ordenadas
 * @param gradeOf (studentId, activityId) => student_grade | undefined
 */
export function fillEvaluationSheet(workbook, sheetName, { students, activitiesByKind, gradeOf }) {
  const ws = workbook.getWorksheet(sheetName)
  if (!ws) throw new Error(`El archivo no tiene la hoja «${sheetName}».`)
  const avgCol = averageColumn(ws)
  if (!avgCol) throw new Error(`La hoja «${sheetName}» no tiene la columna «CALIFICACIÓN» de evidencias.`)
  const maxEvidences = avgCol - COL.firstEvidence

  const exam = activitiesByKind.exam ?? []
  const integradora = activitiesByKind.integradora ?? []
  const evidences = (activitiesByKind.simple ?? []).slice(0, maxEvidences)
  const n = evidences.length

  for (let i = 0; i < maxEvidences; i++) {
    ws.getCell(HEADER_ROW, COL.firstEvidence + i).value = i < n ? evidences[i].name : null
  }

  const rows = studentRows(ws)
  const { byRow, unmatched, unmatchedRows } = matchStudents(rows, students)
  const avgLetter = colLetter(avgCol)
  const lastEvidence = colLetter(COL.firstEvidence + Math.max(n, 1) - 1)

  for (const { row } of rows) {
    if (n > 0) {
      // Igual que en KardexPro: las evidencias sin calificar no cuentan ("Falta" va como 0)
      ws.getCell(row, avgCol).value = { formula: `IFERROR(AVERAGE(Q${row}:${lastEvidence}${row}),0)` }
      // Algunas hojas traen un número fijo en "Ev. Simples": se restaura la referencia al promedio
      const simples = ws.getCell(row, COL.simples)
      if (!simples.formula) simples.value = { formula: `${avgLetter}${row}` }
    }
    const st = byRow.get(row)
    if (!st) continue
    if (exam.length) ws.getCell(row, COL.exam).value = averageScore(exam, gradeOf, st.id)
    if (integradora.length) ws.getCell(row, COL.integradora).value = averageScore(integradora, gradeOf, st.id)
    for (let i = 0; i < maxEvidences; i++) {
      ws.getCell(row, COL.firstEvidence + i).value =
        i < n ? activityScore(evidences[i], gradeOf(st.id, evidences[i].id)) : null
    }
  }

  // Excel recalcula todas las fórmulas al abrir el archivo
  workbook.calcProperties = { ...workbook.calcProperties, fullCalcOnLoad: true }

  return {
    matched: byRow.size,
    unmatched,
    unmatchedRows,
    evidences: n,
    maxEvidences,
    truncated: Math.max((activitiesByKind.simple ?? []).length - maxEvidences, 0),
  }
}
