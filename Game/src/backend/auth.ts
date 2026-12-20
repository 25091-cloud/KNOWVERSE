// Supabase Auth: guest (anonymous) accounts, email sign-up / sign-in, upgrading a guest to email (keeps all
// progress), sign-out. Sessions persist in local storage and refresh automatically.
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { onlineConfigured, SUPABASE_KEY, SUPABASE_URL } from "./config";

export interface AuthResult { ok: boolean; message: string; needsConfirmation?: boolean }

export function friendlyAuthError(message: string, status?: number): string {
  const m = message.toLowerCase();
  if (m.includes("fetch") || m.includes("network") || status === 0) return "No connection to the server. You can keep playing offline; progress will sync later.";
  if (m.includes("anonymous")) return "Guest accounts are disabled on this server. Please create an account with email.";
  if (m.includes("invalid login") || m.includes("invalid credentials")) return "Wrong email or password (or the email is not confirmed yet).";
  if (m.includes("already registered") || m.includes("already been registered")) return "This email already has an account. Sign in instead.";
  if (m.includes("password")) return message;
  if (status === 429 || m.includes("rate limit")) return "Too many attempts. Please wait a minute and try again.";
  return message || "Something went wrong. Please try again.";
}

export class Auth {
  readonly client: SupabaseClient | null;
  session: Session | null = null;
  private listeners: (() => void)[] = [];

  constructor() {
    this.client = onlineConfigured()
      ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "kv_auth", detectSessionInUrl: false } })
      : null;
  }

  async init() {
    if (!this.client) return;
    try {
      const { data } = await this.client.auth.getSession();
      this.session = data.session;
    } catch { this.session = null; }
    this.client.auth.onAuthStateChange((_e, s) => { this.session = s; this.emit(); });
    this.emit();
  }

  onChange(f: () => void) { this.listeners.push(f); }
  private emit() { for (const l of this.listeners) l(); }

  get configured() { return !!this.client; }
  get signedIn() { return !!this.session?.access_token; }
  get isGuest() { return !!this.session?.user?.is_anonymous; }
  get userId() { return this.session?.user?.id ?? ""; }
  get email() { return this.session?.user?.email ?? ""; }
  get accessToken() { return this.session?.access_token ?? ""; }

  /** Valid access token (refreshing it if it is about to expire), or "" when signed out / offline. */
  async token(): Promise<string> {
    if (!this.client || !this.session) return "";
    const exp = (this.session.expires_at ?? 0) * 1000;
    if (exp - Date.now() < 60_000) {
      try {
        const { data } = await this.client.auth.refreshSession();
        if (data.session) this.session = data.session;
      } catch { /* offline: keep the old token */ }
    }
    return this.session?.access_token ?? "";
  }

  async signInAsGuest(): Promise<AuthResult> {
    if (!this.client) return { ok: false, message: "Online features are not configured in this build." };
    try {
      const { data, error } = await this.client.auth.signInAnonymously();
      if (error) return { ok: false, message: friendlyAuthError(error.message, error.status) };
      this.session = data.session;
      this.emit();
      return { ok: true, message: "" };
    } catch (e) { return { ok: false, message: friendlyAuthError(String((e as Error).message ?? e), 0) }; }
  }

  async signUp(email: string, password: string, username: string): Promise<AuthResult> {
    if (!this.client) return { ok: false, message: "Online features are not configured in this build." };
    try {
      const { data, error } = await this.client.auth.signUp({ email: email.trim(), password, options: { data: { username } } });
      if (error) return { ok: false, message: friendlyAuthError(error.message, error.status) };
      if (!data.session) return { ok: true, needsConfirmation: true, message: "Check your email to confirm your account, then sign in." };
      this.session = data.session; this.emit();
      return { ok: true, message: "Account created." };
    } catch (e) { return { ok: false, message: friendlyAuthError(String((e as Error).message ?? e), 0) }; }
  }

  async signIn(email: string, password: string): Promise<AuthResult> {
    if (!this.client) return { ok: false, message: "Online features are not configured in this build." };
    try {
      const { data, error } = await this.client.auth.signInWithPassword({ email: email.trim(), password });
      if (error) return { ok: false, message: friendlyAuthError(error.message, error.status) };
      this.session = data.session; this.emit();
      return { ok: true, message: "Signed in." };
    } catch (e) { return { ok: false, message: friendlyAuthError(String((e as Error).message ?? e), 0) }; }
  }

  /** Turns the guest account into an email account; the user id (and all progress) stays the same. */
  async upgradeGuest(email: string, password: string): Promise<AuthResult> {
    if (!this.client || !this.isGuest) return { ok: false, message: "Only guest accounts can be upgraded." };
    try {
      const { error } = await this.client.auth.updateUser({ email: email.trim(), password });
      if (error) return { ok: false, message: friendlyAuthError(error.message, error.status) };
      return { ok: true, needsConfirmation: true, message: "Check your email to confirm the address. Your progress is kept." };
    } catch (e) { return { ok: false, message: friendlyAuthError(String((e as Error).message ?? e), 0) }; }
  }

  async signOut() {
    if (!this.client) return;
    try { await this.client.auth.signOut(); } catch { /* offline */ }
    this.session = null;
    this.emit();
  }
}
