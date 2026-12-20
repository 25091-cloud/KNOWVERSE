// Public client configuration. The publishable key is designed to ship in apps: every table is protected by
// Row Level Security and all rewards are re-graded by server functions. No AI key is ever in the client -
// the generate-adventure Edge Function reads it from Supabase Vault.
export const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL ?? "https://ccczjrpopdijadzxucic.supabase.co";
export const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_CpsX_71rshHfBDP9Z8H3ug_nUWEgA17";
export const GENERATOR_FUNCTION = "generate-adventure";
export const onlineConfigured = () => SUPABASE_URL.startsWith("https://") && SUPABASE_KEY.length > 10;
