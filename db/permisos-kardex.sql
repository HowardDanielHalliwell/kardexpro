-- Migración: permisos del schema kardex para la Data API.
-- Ejecutar UNA VEZ en Supabase → SQL Editor (idempotente).
--
-- Síntoma: "permission denied for schema kardex" al cargar grupos. El schema
-- es personalizado y ningún rol tenía USAGE ni grants sobre sus tablas.
-- La seguridad por fila la siguen dando las políticas RLS (auth.uid()).

grant usage on schema kardex to authenticated, service_role;

-- Docentes con sesión: CRUD en sus tablas (RLS filtra por dueño).
-- classroom_tokens queda fuera a propósito: solo la toca el backend.
grant select, insert, update, delete on
  kardex.profiles,
  kardex.groups,
  kardex.students,
  kardex.subjects,
  kardex.evaluation_components,
  kardex.activities,
  kardex.student_grades,
  kardex.conduct_logs
to authenticated;

-- La vista era del owner postgres y saltaba RLS: con security_invoker
-- respeta las políticas de las tablas de quien consulta.
alter view kardex.v_student_averages set (security_invoker = on);
grant select on kardex.v_student_averages to authenticated;

grant usage, select on all sequences in schema kardex to authenticated;

-- Backend de Vercel (service role, salta RLS)
grant all on all tables in schema kardex to service_role;
grant all on all sequences in schema kardex to service_role;
