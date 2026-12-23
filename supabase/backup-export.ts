// Supabase Edge Function: backup-export (live seit 23.12.2026, verify_jwt = false)
//
// Liefert dem Google-Skript (supabase/google-drive-backup.gs) alles für das wöchentliche
// Backup nach Google Drive. Zugang nur mit dem Schlüssel, den die App unter
// Mehr > Backup erzeugt (Header x-backup-token, gespeichert ist nur seine Prüfsumme).
//
// Aktionen im Body:
//   { action: "data" }                      alle Einträge als JSON, zum Wiederherstellen
//   { action: "xlsx" }                      dasselbe als Excel-Datei, zum Lesen und Importieren
//   { action: "photo", path }               ein Foto
//   { action: "done", entries, photos }     Google meldet: alles liegt in Drive

import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import * as XLSX from "npm:xlsx@0.18.5";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Neuer Schlüsseltyp (sb_secret_...), sonst der alte service_role-Schlüssel
const SUPABASE_ADMIN_KEY = (() => {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (typeof keys?.default === "string" && keys.default) return keys.default as string;
  } catch { /* alte Umgebung ohne neue Schlüssel */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const PAGE = 500;
const CELL_MAX = 32000; // Excel erlaubt höchstens 32767 Zeichen pro Zelle

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

// Lädt alle Zeilen seitenweise und bricht ab, wenn am Ende etwas fehlt
async function fetchAll(query: () => Row): Promise<Row[]> {
  const rows: Row[] = [];
  let total = 0;
  for (let i = 0; i < 1000; i++) {
    const { data, error, count } = await query().range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(error.message);
    total = count ?? 0;
    if (!data?.length) break;
    rows.push(...data);
    if (rows.length >= total) break;
  }
  if (rows.length !== total) throw new Error(`Unvollständig: ${rows.length} von ${total}`);
  return rows;
}

const photoName = (e: Row) => e.photo_path ? `${e.entry_date}_${String(e.photo_path).split("/").pop()}` : "";
const weekday = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("de-DE", { weekday: "long", timeZone: "UTC" });
const cell = (v: unknown) => String(v ?? "").slice(0, CELL_MAX);

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const admin = createClient(SUPABASE_URL, SUPABASE_ADMIN_KEY);

  const token = req.headers.get("x-backup-token") ?? "";
  if (!/^[0-9a-f]{64}$/.test(token)) return json({ error: "forbidden" }, 403);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const { data: access, error: accessErr } = await admin.from("backup_access").select("user_id").eq("token_hash", hash).maybeSingle();
  if (accessErr) return json({ error: "auth check failed" }, 500);
  if (!access) return json({ error: "forbidden" }, 403);
  const me: string = access.user_id;

  const input = await req.json().catch(() => ({})) as { action?: string; path?: string; entries?: number; photos?: number };

  try {
    if (input.action === "photo") {
      const path = String(input.path ?? "");
      // Nur Fotos, die wirklich an einem eigenen Eintrag hängen
      const { data: own } = await admin.from("entries").select("id").eq("user_id", me).eq("photo_path", path).limit(1);
      if (!own?.length) return json({ error: "not found" }, 404);
      const { data: file, error } = await admin.storage.from("entry-photos").download(path);
      if (error || !file) return json({ error: "photo" }, 502);
      return new Response(file, { headers: { "Content-Type": file.type || "image/jpeg" } });
    }

    if (input.action === "done") {
      const { error } = await admin.from("backup_access").update({
        last_success_at: new Date().toISOString(),
        last_entries: Math.trunc(Number(input.entries)) || 0,
        last_photos: Math.trunc(Number(input.photos)) || 0,
      }).eq("user_id", me);
      return error ? json({ error: error.message }, 500) : json({ ok: true });
    }

    if (input.action !== "data" && input.action !== "xlsx") return json({ error: "action" }, 400);

    const { data: pair } = await admin.from("partnerships").select("partner_id, partner_name").eq("user_id", me).maybeSingle();
    const { data: profile } = await admin.from("profiles").select("settings").eq("id", me).maybeSingle();
    const people = pair ? [me, pair.partner_id] : [me];
    const entries = await fetchAll(() => admin.from("entries").select("*", { count: "exact" })
      .eq("user_id", me).order("entry_date").order("id"));
    const shared = await fetchAll(() => admin.from("shared_entries").select("id, user_id, entry_date, text, created_at, updated_at", { count: "exact" })
      .in("user_id", people).order("entry_date").order("id"));
    const settings = (profile?.settings ?? {}) as Row;
    const myName = settings.displayName || "Ich";
    const who = (id: string) => id === me ? myName : pair?.partner_name ?? "Partner";

    if (input.action === "data") {
      return json({
        app: "Das Beste des Tages", version: 1, created_at: new Date().toISOString(), settings,
        entries: entries.map((e) => ({ ...e, photo_file: photoName(e) || null })),
        shared_entries: shared.map((e) => ({ ...e, from: who(e.user_id) })),
        photos: entries.filter((e) => e.photo_path).map((e) => ({ path: e.photo_path, name: photoName(e) })),
      });
    }

    // Blatt 1 hat dieselben Spalten wie der Export der App und lässt sich dort wieder importieren
    const wb = XLSX.utils.book_new();
    const journal = XLSX.utils.json_to_sheet(entries.map((e) => ({
      entry_date: e.entry_date, best_of_day: cell(e.best_of_day), lotta: cell(e.lotta), thea: cell(e.thea), mood: e.mood, photo: photoName(e),
    })), { header: ["entry_date", "best_of_day", "lotta", "thea", "mood", "photo"] });
    journal["!cols"] = [{ wch: 12 }, { wch: 80 }, { wch: 40 }, { wch: 40 }, { wch: 9 }, { wch: 32 }];
    XLSX.utils.book_append_sheet(wb, journal, "Journal");
    const wir = XLSX.utils.json_to_sheet(shared.map((e) => ({
      Datum: e.entry_date, Wochentag: weekday(e.entry_date), Von: who(e.user_id), Text: cell(e.text),
    })), { header: ["Datum", "Wochentag", "Von", "Text"] });
    wir["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 100 }];
    XLSX.utils.book_append_sheet(wb, wir, "Wir zwei");
    const bytes = XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true });
    return new Response(bytes, { headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "x-entry-count": String(entries.length), "x-shared-count": String(shared.length),
    } });
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
