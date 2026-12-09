-- Pilot v28 : Espace comptable (transmission par période, contrôles, demandes et commentaires du cabinet).
-- À exécuter une fois dans Supabase > SQL Editor. Idempotent. N'efface et ne modifie aucune donnée existante.
-- Sans cette migration, l'Espace comptable fonctionne (historique gardé dans le navigateur) mais les demandes au cabinet sont désactivées.

-- Fonction : l'utilisateur connecté est-il un cabinet invité (acces_comptable) par l'entreprise o ?
create or replace function public.compta_est_cabinet(o uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.acces_comptable a
                 where a.owner_id = o and lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function public.compta_est_cabinet(uuid) from public, anon;
grant execute on function public.compta_est_cabinet(uuid) to authenticated;

create table if not exists public.compta_transmissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  periode_debut date not null, periode_fin date not null,
  nb_pieces int not null default 0, nb_erreurs int not null default 0,
  items jsonb not null default '[]', erreurs jsonb not null default '[]',
  statut text not null default 'Préparée' check (statut in ('Préparée','Remise confirmée')),
  confirmee_le timestamptz, parent_id uuid, note text,
  created_at timestamptz not null default now()
);
create table if not exists public.compta_traitees (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cle text not null, auteur_email text, created_at timestamptz not null default now(),
  unique (user_id, cle)
);
create table if not exists public.compta_demandes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null default 'demande' check (kind in ('demande','commentaire')),
  objet text not null, detail text, ref_cle text,
  statut text not null default 'Ouverte' check (statut in ('Ouverte','Répondue','Validée')),
  auteur_email text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.compta_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  demande_id uuid not null references public.compta_demandes(id) on delete cascade,
  auteur_email text, auteur_role text not null check (auteur_role in ('entreprise','cabinet')),
  texte text, doc_chemin text, doc_nom text, created_at timestamptz not null default now()
);
create table if not exists public.compta_validations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  cle text not null, statut text not null check (statut in ('Acceptée','À corriger')),
  commentaire text, auteur_email text, updated_at timestamptz not null default now(),
  unique (user_id, cle)
);
create index if not exists compta_dem_user_idx on public.compta_demandes (user_id, updated_at desc);
create index if not exists compta_msg_dem_idx on public.compta_messages (demande_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['compta_transmissions','compta_traitees','compta_demandes','compta_messages','compta_validations'] loop
    execute format('alter table public.%I enable row level security', t);
    -- le cabinet invité peut LIRE le suivi de l'entreprise qui l'a invité
    execute format('drop policy if exists cabinet_lecture on public.%I', t);
    execute format('create policy cabinet_lecture on public.%I for select using (public.compta_est_cabinet(user_id))', t);
  end loop;
  -- l'entreprise gère ses propres données (sauf les validations, réservées au cabinet)
  foreach t in array array['compta_transmissions','compta_traitees','compta_demandes','compta_messages'] loop
    execute format('drop policy if exists own on public.%I', t);
    execute format('create policy own on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
  execute 'drop policy if exists own_lecture on public.compta_validations';
  execute 'create policy own_lecture on public.compta_validations for select using (user_id = auth.uid())';
  -- le cabinet peut ouvrir des demandes, y répondre et poser sa validation, uniquement chez l'entreprise qui l'a invité
  foreach t in array array['compta_demandes','compta_messages','compta_validations'] loop
    execute format('drop policy if exists cabinet_ecriture on public.%I', t);
    execute format('create policy cabinet_ecriture on public.%I for insert with check (public.compta_est_cabinet(user_id))', t);
    execute format('drop policy if exists cabinet_maj on public.%I', t);
    execute format('create policy cabinet_maj on public.%I for update using (public.compta_est_cabinet(user_id)) with check (public.compta_est_cabinet(user_id))', t);
  end loop;
end $$;
-- Le cabinet doit aussi pouvoir créer une notification pour l'entreprise : à contrôler dans votre schéma (la notification est facultative, l'application continue sans).
