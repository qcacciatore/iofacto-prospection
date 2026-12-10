"use server";
// Actions de relecture (R11). Chaque action passe par une RPC SQL qui revérifie
// le rôle admin et applique les garde-fous (pied de message, opposition, statut).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/supabase";

async function call(fn: string, args: Record<string, unknown>, back: string) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) redirect("/login");
  const { error } = await sb.rpc(fn, args);
  revalidatePath("/review");
  if (error) redirect(`${back}?err=${encodeURIComponent(error.message)}`);
}

const id = (f: FormData) => String(f.get("lead_id") ?? "");

export async function saveDraft(f: FormData) {
  const back = `/review/${id(f)}`;
  await call("admin_update_draft", { p_lead_id: id(f), p_subject: String(f.get("subject") ?? ""), p_body_core: String(f.get("body_core") ?? "") }, back);
  redirect(`${back}?ok=${encodeURIComponent("Brouillon enregistré")}`);
}

export async function approveDraft(f: FormData) {
  await call("admin_approve_draft", { p_lead_id: id(f) }, `/review/${id(f)}`);
  redirect(`/review?ok=${encodeURIComponent("Brouillon validé : prêt à l'envoi")}`);
}

export async function unapproveDraft(f: FormData) {
  await call("admin_unapprove_draft", { p_lead_id: id(f) }, `/review/${id(f)}`);
  redirect(`/review/${id(f)}`);
}

export async function rejectLead(f: FormData) {
  await call("admin_reject_lead", { p_lead_id: id(f), p_reason: String(f.get("reason") ?? "") }, `/review/${id(f)}`);
  redirect(`/review?ok=${encodeURIComponent("Lead rejeté")}`);
}

export async function regenerateDraft(f: FormData) {
  await call("admin_regenerate_draft", { p_lead_id: id(f) }, `/review/${id(f)}`);
  redirect(`/review?ok=${encodeURIComponent("Régénération demandée (prochain passage, sous 10 min)")}`);
}

// Envoi de test : uniquement à l'adresse de l'administrateur connecté (fonction send-test).
export async function sendTest(f: FormData) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) redirect("/login");
  const back = `/review/${id(f)}`;
  const { data: { session } } = await sb.auth.getSession();
  const { data, error } = await sb.functions.invoke("send-test", {
    body: { lead_id: id(f), to: String(f.get("to") ?? "").trim() || undefined },
    headers: session ? { Authorization: `Bearer ${session.access_token}` } : {},
  });
  if (error) {
    let msg = error.message;
    try { msg = (await (error as { context?: Response }).context?.json())?.error ?? msg; } catch { /* corps illisible */ }
    redirect(`${back}?err=${encodeURIComponent("Test non envoyé : " + msg)}`);
  }
  const note = data?.list_unsubscribe_header === false ? " (sans en-tête List-Unsubscribe : Brevo l'a refusé)" : "";
  redirect(`${back}?ok=${encodeURIComponent(`Test envoyé à ${data?.to}${note}`)}`);
}
