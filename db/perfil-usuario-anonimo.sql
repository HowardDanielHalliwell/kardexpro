-- Migración: proteger el alta de usuarios ANÓNIMOS.
-- Ejecutar UNA VEZ en Supabase → SQL Editor (idempotente).
--
-- CONTEXTO: este proyecto de Supabase (ayyqynnvudswukpqjqit) es COMPARTIDO
-- con otros proyectos (p. ej. Proyecto Grace) que usan sign-in ANÓNIMO.
-- El trigger `kardex_on_auth_user_created` (función kardex.handle_new_user)
-- crea un registro en kardex.profiles(id, full_name) por CADA usuario nuevo
-- de auth.users. Un usuario anónimo no trae email ni full_name → el trigger
-- fallaba e impedía crear cualquier usuario anónimo en TODO el Supabase, con
-- "Database error creating anonymous user" (HTTP 500).
--
-- NOTA: el schema base de kadexpro (kardex.profiles, kardex.handle_new_user,
-- el trigger, etc.) se creó a mano en el dashboard y no vive en este repo.
-- Este archivo solo corrige el trigger; no lo recrea desde cero.
--
-- FIX: recrear el trigger con una condición WHEN para que NO dispare con
-- usuarios anónimos. No se toca la función — kadexpro sigue creando el perfil
-- igual para sus usuarios normales (que siempre llegan con email).

drop trigger if exists kardex_on_auth_user_created on auth.users;

create trigger kardex_on_auth_user_created
  after insert on auth.users
  for each row
  when (new.is_anonymous is not true)
  execute function kardex.handle_new_user();

-- Verificación: la definición debe incluir WHEN ((new.is_anonymous IS NOT TRUE)):
-- select pg_get_triggerdef(oid) from pg_trigger
-- where tgname = 'kardex_on_auth_user_created';
