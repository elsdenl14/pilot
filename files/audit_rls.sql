-- Pilot : requêtes de VÉRIFICATION (lecture seule, ne modifient rien) pour les points 9 à 11 de l'audit.
-- À lancer dans Supabase > SQL Editor, de préférence sur l'environnement de développement d'abord.
-- Chaque requête doit renvoyer 0 ligne (sauf indication contraire). Toute ligne renvoyée est à examiner.

-- 1. Tables du schéma public SANS sécurité par ligne (RLS) : à corriger
select c.relname as table_sans_rls
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
order by 1;

-- 2. Tables avec RLS activée mais AUCUNE politique (inaccessibles au navigateur : normal pour gmail_*, stripe_events, sinon à examiner)
select c.relname as table_rls_sans_politique
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname)
order by 1;

-- 3. Politiques trop larges : using (true) ou sans condition, ou donnant l'accès au rôle anon
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and (coalesce(qual, '') in ('true', '(true)') or coalesce(with_check, '') in ('true', '(true)') or 'anon' = any(roles) or 'public' = any(roles))
order by 1, 2;

-- 4. Politiques qui ne mentionnent ni user_id ni auth.uid() ni une fonction d'appartenance à l'entreprise (à relire à la main)
select tablename, policyname, cmd, qual
from pg_policies
where schemaname = 'public' and coalesce(qual, '') !~* '(user_id|auth\.uid|owner|entreprise|has_|est_)'
order by 1, 2;

-- 5. Vues sans security_invoker : elles contournent la RLS de leurs tables (fuite possible entre entreprises)
select c.relname as vue_sans_security_invoker
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'v'
  and not coalesce((select option_value = 'true' from pg_options_to_table(c.reloptions) where option_name = 'security_invoker'), false)
order by 1;

-- 6. Fonctions SECURITY DEFINER (s'exécutent avec les droits de leur propriétaire) : vérifier chacune, et qui peut les appeler
select p.proname as fonction, pg_get_function_identity_arguments(p.oid) as arguments,
       has_function_privilege('anon', p.oid, 'execute') as appelable_par_anon,
       has_function_privilege('authenticated', p.oid, 'execute') as appelable_par_connecte,
       p.proconfig as reglages
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
order by 1;
-- attendu : auto_claim, auto_run_user, auto_executer_regles → appelable_par_anon = false ET appelable_par_connecte = false ;
--           auto_executer_mes_regles → connecté = true, anon = false ; reglages doit contenir search_path=public.

-- 7. Droits directs du rôle anon sur les tables (doit être vide, ou limité à ce que vous avez voulu publier)
select table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and grantee = 'anon'
order by 1, 2;

-- 8. Buckets de stockage publics (les documents clients ne doivent pas y être)
select id, name, public from storage.buckets order by 1;
-- 9. Politiques du stockage
select policyname, cmd, roles, qual from pg_policies where schemaname = 'storage' order by 2, 1;

-- 10. Isolation entre entreprises : test à faire À LA MAIN avec 2 comptes de test.
--     Connecté en tant que A, dans la console du navigateur de Pilot :
--       await sb.from('clients').select('id,user_id').neq('user_id', '<id du compte A>')
--     doit renvoyer une liste vide (idem pour devis, factures, paiements, depenses, taches, prefs, notifications).

-- 11. Secrets (à vérifier dans le tableau de bord, pas en SQL) :
--     - Project Settings > Edge Functions > Secrets : STRIPE_WEBHOOK_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SITE_URL présents ;
--     - la clé « service_role » ne doit JAMAIS apparaître dans config.js ni dans le navigateur (seule la clé « anon » y va) ;
--     - Edge Functions : stripe-webhook déployée avec --no-verify-jwt (la signature Stripe fait foi), gmail / pay-checkout / assistant-ia AVEC vérification JWT.
