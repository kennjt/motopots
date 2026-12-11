create function public.expense_purchase_line_table_exists()
returns boolean
language sql
stable
set search_path = pg_catalog
as $function$
  select pg_catalog.to_regclass('public.supplier_purchase_line') is not null;
$function$;

revoke all on function public.expense_purchase_line_table_exists()
from public, anon, authenticated;

grant execute on function public.expense_purchase_line_table_exists()
to service_role;
