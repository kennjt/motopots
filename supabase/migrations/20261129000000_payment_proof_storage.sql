-- Review and apply manually. This migration is intentionally not executed by Codex.
-- Payment-proof objects are private and must be addressed as <auth.uid()>/<file>.

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'payment-proofs',
  'payment-proofs',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
);

create policy "Customers can upload own payment proofs"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and lower(storage.extension(name)) in ('jpg', 'jpeg', 'png', 'webp')
    and exists (
      select 1
        from public.customer
       where customer.auth_user_id = (select auth.uid())
    )
  );

create policy "Customers can view own payment proofs"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'payment-proofs'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
    and exists (
      select 1
        from public.customer
       where customer.auth_user_id = (select auth.uid())
    )
  );

create policy "Authorized employees can view payment proofs"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'payment-proofs'
    and ((select public.is_owner()) or (select public.is_staff()))
  );

-- No update or delete policies are created. Existing proofs cannot be replaced
-- or removed through the client using these policies.
