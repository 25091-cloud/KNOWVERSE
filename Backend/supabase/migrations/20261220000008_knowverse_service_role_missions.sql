-- The generate-adventure Edge Function compares new AI questions with the questions of the player's earlier
-- adventures on the same subject, so it never repeats them. It reads those questions from public.missions.
grant select on table public.missions to service_role;
