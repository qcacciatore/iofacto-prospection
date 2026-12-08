import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase";

async function signIn(formData: FormData) {
  "use server";
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({
    email: String(formData.get("email") ?? ""),
    password: String(formData.get("password") ?? ""),
  });
  if (error) redirect("/login?error=1");
  redirect("/");
}

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <form className="login" action={signIn}>
      <h1>Connexion</h1>
      <input name="email" type="email" placeholder="email" required autoComplete="username" />
      <input name="password" type="password" placeholder="mot de passe" required autoComplete="current-password" />
      <button type="submit">Se connecter</button>
      {error && <p className="err">Identifiants invalides.</p>}
      <p className="muted">Accès réservé aux comptes listés dans <code>admin_users</code>.</p>
    </form>
  );
}
