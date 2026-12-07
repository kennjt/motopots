-- Records policy acceptance during customer Auth registration.
-- Apply after reviewing the existing Auth trigger chain.

create table if not exists public.customer_policy_acceptance (
  user_id uuid primary key references auth.users(id) on delete cascade,
  terms_accepted boolean not null default false check (terms_accepted),
  privacy_accepted boolean not null default false check (privacy_accepted),
  accepted_at timestamptz not null default timezone('utc', now()),
  terms_version text not null,
  privacy_version text not null
);

alter table public.customer_policy_acceptance enable row level security;

create or replace function public.record_customer_policy_acceptance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.raw_user_meta_data ->> 'account_type' is distinct from 'customer'
     or new.raw_user_meta_data ->> 'terms_accepted' is distinct from 'true'
     or new.raw_user_meta_data ->> 'privacy_accepted' is distinct from 'true'
     or new.raw_user_meta_data ->> 'terms_version' is distinct from '1.0'
     or new.raw_user_meta_data ->> 'privacy_version' is distinct from '1.0' then
    raise exception 'Both policy acceptances are required to create a customer account';
  end if;

  insert into public.customer_policy_acceptance (
    user_id, terms_accepted, privacy_accepted, accepted_at,
    terms_version, privacy_version
  ) values (
    new.id, true, true, timezone('utc', now()), '1.0', '1.0'
  );

  return new;
end;
$$;

revoke all on public.customer_policy_acceptance from anon, authenticated;
grant all on public.customer_policy_acceptance to service_role;

drop trigger if exists on_auth_user_policy_acceptance on auth.users;
create trigger on_auth_user_policy_acceptance
  after insert on auth.users
  for each row execute function public.record_customer_policy_acceptance();
