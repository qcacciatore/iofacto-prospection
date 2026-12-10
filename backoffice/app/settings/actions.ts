"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/supabase";

const s = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function saveSender(f: FormData) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) redirect("/login");
  const { error } = await sb.rpc("admin_update_sender_settings", {
    p_sender_name: s(f, "sender_name"),
    p_sender_url: s(f, "sender_url"),
    p_sender_siren: s(f, "sender_siren"),
    p_sender_address: s(f, "sender_address"),
    p_privacy_url: s(f, "privacy_url"),
    p_cta_url: s(f, "cta_url"),
    p_unsubscribe_base_url: s(f, "unsubscribe_base_url"),
    p_draft_daily_cap: Number(s(f, "draft_daily_cap")) || null,
  });
  revalidatePath("/settings");
  redirect(`/settings?${error ? "err=" + encodeURIComponent(error.message) : "ok=" + encodeURIComponent("Réglages enregistrés")}`);
}

export async function saveOffer(f: FormData) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) redirect("/login");
  const { error } = await sb.rpc("admin_upsert_sector_offer", {
    p_naf_prefix: s(f, "naf_prefix"),
    p_label: s(f, "label"),
    p_offer: s(f, "offer"),
    p_enabled: f.get("enabled") === "on",
  });
  revalidatePath("/settings");
  redirect(`/settings?${error ? "err=" + encodeURIComponent(error.message) : "ok=" + encodeURIComponent("Offre enregistrée")}#offres`);
}

export async function saveSending(f: FormData) {
  const { sb, isAdmin } = await requireAdmin();
  if (!isAdmin) redirect("/login");
  const minutes = (k: string) => (s(f, k) ? Math.round(Number(s(f, k)) * 60) : null);
  const { error } = await sb.rpc("admin_update_send_settings", {
    p_sending_enabled: f.get("sending_enabled") === "on",
    p_sender_email: s(f, "sender_email"),
    p_reply_to_email: s(f, "reply_to_email"),
    p_daily_cap: Number(s(f, "daily_cap")) || null,
    p_min_interval: minutes("min_interval_min"),
    p_max_interval: minutes("max_interval_min"),
    p_window_start: s(f, "send_window_start") || null,
    p_window_end: s(f, "send_window_end") || null,
  });
  revalidatePath("/settings");
  redirect(`/settings?${error ? "err=" + encodeURIComponent(error.message) : "ok=" + encodeURIComponent("Réglages d'envoi enregistrés")}#envoi`);
}
