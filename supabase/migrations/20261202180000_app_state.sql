-- Dados do Sistema de Grade Horária: um registro (JSON) por conta.
create table public.app_state (
  owner uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

create policy "cada conta lê os próprios dados" on public.app_state
  for select to authenticated using (owner = (select auth.uid()));
create policy "cada conta cria os próprios dados" on public.app_state
  for insert to authenticated with check (owner = (select auth.uid()));
create policy "cada conta altera os próprios dados" on public.app_state
  for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));

revoke all on public.app_state from anon;
grant select, insert, update on public.app_state to authenticated;

-- Gravação com controle de versão: só grava se a versão no banco for a esperada.
-- Retorna a nova versão, ou NULL quando outra pessoa/computador gravou antes (conflito).
create or replace function public.save_state(p_data jsonb, p_expected bigint)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v bigint;
begin
  if auth.uid() is null then
    raise exception 'não autenticado';
  end if;
  if p_expected is null then
    insert into public.app_state (owner, data, version)
    values (auth.uid(), p_data, 1)
    on conflict (owner) do nothing
    returning version into v;
    return v;
  end if;
  update public.app_state
     set data = p_data, version = version + 1, updated_at = now()
   where owner = auth.uid() and version = p_expected
  returning version into v;
  return v;
end;
$$;

revoke all on function public.save_state(jsonb, bigint) from public, anon;
grant execute on function public.save_state(jsonb, bigint) to authenticated;
