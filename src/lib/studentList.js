// Convierte las filas crudas de una hoja (Excel/CSV) en alumnos
// { list_number?, full_name, email? }.
//
// Formatos reconocidos:
//  - Lista con encabezado ("No." / "N/P", "NOMBRE DEL ALUMNO", "Correo"…), con
//    títulos arriba y totales abajo: archivo de evaluación de la escuela,
//    listas propias por materia.
//  - Exportación de Google Classroom: columnas "Apellido" y "Nombre" (+ filas
//    "Fecha" y "Puntos" que no son alumnos).
//  - Lista simple sin encabezado: número, nombre y/o correo en cualquier orden.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const normalize = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()

const NAME_HEADER = /^(NOMBRE( COMPLETO)?( DEL? (ALUMNO|ALUMNA|ESTUDIANTE))?|ALUMNOS?|ESTUDIANTES?)$/
const NUMBER_HEADER = /^(NO\.?|N\/P|NUM\.?|NUMERO( DE LISTA)?|#|LISTA)$/
const EMAIL_HEADER = /CORREO|E-?MAIL/
const LAST_NAME_HEADER = /^APELLIDOS?$/
const HEADER_WORDS = /^(no\.?|núm\.?|numero|número|lista|#|nombre(s)?|alumno(s)?|apellido(s)?|estudiante(s)?|nombre completo|correo( electr[oó]nico)?|e-?mail)$/i
// Filas donde termina la lista: totales ("PROMEDIO GRUPAL") o secciones que
// no son alumnos activos ("B A J A S …", "ALUMNOS PENDIENTES DE …")
const FOOTER_RE = /^(PROMEDIO|BAJAS|B A J A S|ALUMNOS PENDIENTES)/

const cellsOf = (row) => (row ?? []).map((c) => (c == null ? '' : String(c).trim()))
// Quita marcas que algunas listas agregan al nombre ("NOMBRE *")
const cleanName = (s) => s.replace(/[*]+/g, ' ').replace(/\s+/g, ' ').trim()

function findHeader(rows) {
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const cells = cellsOf(rows[i]).map(normalize)
    const nameCol = cells.findIndex((c) => NAME_HEADER.test(c))
    const lastNameCol = cells.findIndex((c) => LAST_NAME_HEADER.test(c))
    if (nameCol === -1) continue
    return {
      index: i,
      nameCol,
      lastNameCol, // formato Classroom: "Apellido" + "Nombre"
      numberCol: cells.findIndex((c) => NUMBER_HEADER.test(c)),
      emailCol: cells.findIndex((c) => EMAIL_HEADER.test(c)),
    }
  }
  return null
}

function parseWithHeader(rows, header) {
  const parsed = []
  for (const row of rows.slice(header.index + 1)) {
    const cells = cellsOf(row)
    if (cells.some((c) => FOOTER_RE.test(normalize(c)))) break

    const name = cells[header.nameCol] ?? ''
    let fullName
    if (header.lastNameCol !== -1) {
      const lastName = cells[header.lastNameCol] ?? ''
      if (!name || !lastName) continue // filas "Fecha" / "Puntos" de Classroom
      fullName = `${lastName} ${name}`
    } else {
      // Un renglón sin nombre después de los alumnos cierra la lista (lo que
      // sigue son lugares vacíos, conteos o secciones de bajas)
      if (!name.trim() && parsed.length > 0) break
      fullName = name
    }
    fullName = cleanName(fullName)
    // Un nombre real tiene al menos dos palabras ("M"/"H" son conteos por sexo)
    if (fullName.split(' ').length < 2 || !/[a-zA-ZÀ-ÿ]/.test(fullName)) continue

    const numberCell = header.numberCol !== -1 ? Number(cells[header.numberCol]) : NaN
    const listNumber = Number.isInteger(numberCell) && numberCell > 0 ? numberCell : null
    const emailCell = header.emailCol !== -1 ? cells[header.emailCol] : ''
    const email = EMAIL_RE.test(emailCell) ? emailCell : cells.find((c) => EMAIL_RE.test(c)) ?? ''

    parsed.push({ list_number: listNumber, full_name: fullName, email: email.toLowerCase() })
  }
  return parsed
}

// Lista sin encabezado: las celdas con forma de correo se reconocen solas
function parseLoose(rows) {
  const parsed = []
  for (const row of rows) {
    const cells = cellsOf(row).filter((c) => c !== '')
    if (cells.length === 0) continue

    let listNumber = null
    let email = ''
    const nameParts = []
    for (const cell of cells) {
      const asNumber = Number(cell)
      if (EMAIL_RE.test(cell)) {
        if (!email) email = cell.toLowerCase()
      } else if (listNumber === null && Number.isInteger(asNumber) && asNumber > 0 && asNumber < 500 && cell.length <= 4) {
        listNumber = asNumber
      } else if (Number.isNaN(asNumber)) {
        nameParts.push(cell)
      }
    }
    const fullName = cleanName(nameParts.join(' '))
    if (!fullName) continue
    // Descarta filas de encabezado ("No.", "Nombre del alumno", "Correo", etc.)
    if (nameParts.every((p) => HEADER_WORDS.test(p))) continue
    parsed.push({ list_number: listNumber, full_name: fullName, email })
  }
  return parsed
}

export function parseStudentRows(rows) {
  const header = findHeader(rows)
  return header ? parseWithHeader(rows, header) : parseLoose(rows)
}

// Clave de un grupo para buscar su hoja en el archivo de listas de la
// escuela ("S 3°B", "B 2°A"): nivel + año + letra. En bachillerato el grupo
// se nombra por semestre y la hoja por año: 3er semestre → 2° año.
function groupKey(group) {
  const name = normalize(group?.name)
  const level = /SECUNDARIA/.test(name) ? 'S' : /BACHILLERATO/.test(name) ? 'B' : /PRIMARIA/.test(name) ? 'P' : ''
  const letter = name.match(/\b([A-Z])$/)?.[1] ?? ''
  let year = Number(group?.grade) || Number(name.match(/\d/)?.[0]) || 0
  if (level === 'B' && /SEMESTRE/.test(name)) year = Math.ceil(year / 2)
  return level && year && letter ? `${level}${year}${letter}` : ''
}

const sheetKey = (sheetName) => normalize(sheetName).replace(/[^A-Z0-9]/g, '')

// Hoja que corresponde al grupo; si ninguna coincide, la primera con alumnos
export function guessListSheet(sheets, group) {
  const key = groupKey(group)
  const withStudents = sheets.filter((s) => s.students.length > 0)
  return (key && withStudents.find((s) => sheetKey(s.name) === key)?.name) || withStudents[0]?.name || ''
}

export const sameName = (a, b) => normalize(cleanName(a)) === normalize(cleanName(b))
