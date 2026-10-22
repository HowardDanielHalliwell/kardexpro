-- Migración: endurecimiento de seguridad del schema kardex (auditoría 2026-10).
-- Ejecutar UNA VEZ en Supabase → SQL Editor (idempotente).
--
-- 1. conduct_logs.score aceptaba solo 0..10, pero la conducta usa puntos
--    negativos (Disrupción −1, Falta de respeto −2): el registro fallaba.
-- 2. Las políticas no validaban que el alumno pertenezca a un grupo del
--    docente (calificaciones y conducta) ni que el grupo de una materia sea
--    suyo: con un UUID ajeno se podía escribir sobre datos de otro docente.
-- 3. El proyecto de Supabase es compartido y otros proyectos usan sign-in
--    anónimo: esos usuarios tienen rol "authenticated" y podían usar kardex.
-- 4. handle_new_user (SECURITY DEFINER) era ejecutable vía /rpc y, como
--    check_component_percentage, no fijaba search_path.

-- 1 ─────────────────────────────────────────────────────────────────────
alter table kardex.conduct_logs drop constraint if exists conduct_logs_score_check;
alter table kardex.conduct_logs
  add constraint conduct_logs_score_check check (score >= -10 and score <= 10);

-- 4 ─────────────────────────────────────────────────────────────────────
alter function kardex.handle_new_user() set search_path = '';
alter function kardex.check_component_percentage() set search_path = '';
-- El trigger sigue funcionando: EXECUTE solo se exige al crear el trigger
revoke execute on function kardex.handle_new_user() from public, anon, authenticated;

-- 2 ─────────────────────────────────────────────────────────────────────
drop policy if exists "own profile" on kardex.profiles;
create policy "own profile" on kardex.profiles for all to authenticated
  using (id = (select auth.uid()));

drop policy if exists "teacher owns groups" on kardex.groups;
create policy "teacher owns groups" on kardex.groups for all to authenticated
  using (teacher_id = (select auth.uid()));

drop policy if exists "teacher owns students" on kardex.students;
create policy "teacher owns students" on kardex.students for all to authenticated
  using (exists (
    select 1 from kardex.groups g
    where g.id = students.group_id and g.teacher_id = (select auth.uid())
  ));

drop policy if exists "teacher owns subjects" on kardex.subjects;
create policy "teacher owns subjects" on kardex.subjects for all to authenticated
  using (teacher_id = (select auth.uid()))
  with check (
    teacher_id = (select auth.uid())
    and exists (
      select 1 from kardex.groups g
      where g.id = subjects.group_id and g.teacher_id = (select auth.uid())
    )
  );

drop policy if exists "teacher owns components" on kardex.evaluation_components;
create policy "teacher owns components" on kardex.evaluation_components for all to authenticated
  using (exists (
    select 1 from kardex.subjects s
    where s.id = evaluation_components.subject_id and s.teacher_id = (select auth.uid())
  ));

drop policy if exists "teacher owns activities" on kardex.activities;
create policy "teacher owns activities" on kardex.activities for all to authenticated
  using (exists (
    select 1 from kardex.evaluation_components c
    join kardex.subjects s on s.id = c.subject_id
    where c.id = activities.component_id and s.teacher_id = (select auth.uid())
  ));

-- La calificación solo vale si el alumno es del grupo de la materia
drop policy if exists "teacher owns grades" on kardex.student_grades;
create policy "teacher owns grades" on kardex.student_grades for all to authenticated
  using (exists (
    select 1 from kardex.activities a
    join kardex.evaluation_components c on c.id = a.component_id
    join kardex.subjects s on s.id = c.subject_id
    join kardex.students st on st.group_id = s.group_id
    where a.id = student_grades.activity_id
      and st.id = student_grades.student_id
      and s.teacher_id = (select auth.uid())
  ));

drop policy if exists "teacher owns conduct" on kardex.conduct_logs;
create policy "teacher owns conduct" on kardex.conduct_logs for all to authenticated
  using (exists (
    select 1 from kardex.subjects s
    join kardex.students st on st.group_id = s.group_id
    where s.id = conduct_logs.subject_id
      and st.id = conduct_logs.student_id
      and s.teacher_id = (select auth.uid())
  ));

-- 3 ─────────────────────────────────────────────────────────────────────
-- Política RESTRICTIVA: se suma (AND) a las anteriores en todas las tablas
do $$
declare t text;
begin
  foreach t in array array['profiles','groups','students','subjects','evaluation_components',
                           'activities','student_grades','conduct_logs'] loop
    execute format('drop policy if exists "sin usuarios anonimos" on kardex.%I', t);
    execute format(
      'create policy "sin usuarios anonimos" on kardex.%I as restrictive for all to authenticated
         using ((select (auth.jwt() ->> ''is_anonymous'')::boolean) is not true)
         with check ((select (auth.jwt() ->> ''is_anonymous'')::boolean) is not true)', t);
  end loop;
end $$;
