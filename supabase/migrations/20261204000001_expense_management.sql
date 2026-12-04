-- Draft only. Review against the target database and apply manually; Codex does not execute SQL.
-- The existing public.expense table is intentionally not recreated.

alter table public.expense
  add column if not exists receipt_path text,
  add column if not exists receipt_name text,
  add column if not exists receipt_mime text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'expense-receipts',
  'expense-receipts',
  false,
  5242880,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do nothing;

do $$
declare
  expense_receipts storage.buckets%rowtype;
begin
  select *
    into expense_receipts
    from storage.buckets
   where id = 'expense-receipts';

  if not found then
    raise exception 'The expense-receipts bucket does not exist.';
  end if;

  if expense_receipts.name is distinct from 'expense-receipts'
     or expense_receipts.public is distinct from false
     or expense_receipts.file_size_limit is distinct from 5242880
     or expense_receipts.allowed_mime_types is distinct from array[
       'application/pdf',
       'image/jpeg',
       'image/png',
       'image/webp'
     ]::text[] then
    raise exception 'The expense-receipts bucket has unexpected settings.';
  end if;
end;
$$;

do $$
declare
  expense_columns text;
  order_adjustment_columns text;
begin
  select string_agg(format('%I', column_name), ', ' order by ordinal_position)
    into expense_columns
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'expense';

  if expense_columns is null then
    raise exception 'The public.expense table has no columns.';
  end if;

  select string_agg(format('%I', column_name), ', ' order by ordinal_position)
    into order_adjustment_columns
    from information_schema.columns
   where table_schema = 'public'
     and table_name = 'order_adjustment';

  if order_adjustment_columns is null then
    raise exception 'The public.order_adjustment table has no columns.';
  end if;

  execute format(
    'revoke all privileges (%s) on table public.expense from anon, authenticated, service_role',
    expense_columns
  );
  execute format(
    'revoke all privileges (%s) on table public.order_adjustment from anon, authenticated',
    order_adjustment_columns
  );
end;
$$;

-- Existing ACLs are narrowed; RLS policies remain the authorization boundary.
revoke all on table public.expense
from anon, authenticated, service_role;

grant select, insert, update, delete
on table public.expense
to service_role;

revoke all on table public.order_adjustment
from anon, authenticated;

grant select on table public.order_adjustment
to authenticated;

revoke truncate, maintain
on table public.order_adjustment
from service_role;
-- Do not revoke authenticated SELECT on order_adjustment: existing customer and employee RLS reads rely on it.

