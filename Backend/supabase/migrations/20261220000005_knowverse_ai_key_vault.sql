-- AI provider keys can be kept in Supabase Vault (encrypted at rest) instead of Edge Function secrets.
-- Only the generate-adventure function (service role) can read them, and only these two names.
--   select vault.create_secret('<key>', 'gemini_api_key');      -- or 'anthropic_api_key'
--   select vault.update_secret(id, '<new key>') from vault.secrets where name = 'gemini_api_key';

create or replace function public.kv_ai_secret(p_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select ds.decrypted_secret
  from vault.decrypted_secrets ds
  where ds.name = p_name
    and p_name in ('anthropic_api_key', 'gemini_api_key')
  order by ds.updated_at desc nulls last
  limit 1;
$$;

comment on function public.kv_ai_secret(text) is
  'Returns an AI provider key from Vault for the generate-adventure Edge Function. Service role only.';

revoke execute on function public.kv_ai_secret(text) from public, anon, authenticated;
grant execute on function public.kv_ai_secret(text) to service_role;
