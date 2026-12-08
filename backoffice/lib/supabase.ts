import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          try {
            list.forEach(({ name, value, options }) => store.set(name, value, options));
          } catch {
            /* appelé depuis un Server Component : le proxy rafraîchit la session */
          }
        },
      },
    },
  );
}

/** Vérifie session + rôle admin (la RLS reste la vraie barrière). */
export async function requireAdmin() {
  const sb = await supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { sb, user: null, isAdmin: false };
  const { data } = await sb.rpc("is_admin");
  return { sb, user, isAdmin: data === true };
}
