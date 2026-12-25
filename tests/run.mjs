// Alle Prüfungen der App. Start: im Ordner tests "npm install" und dann "npm test".
import fs from 'node:fs';
import path from 'node:path';
import { startServer, launch, makeOpen, reporter, iso, isoYearsAgo, XLSX, JSZip, ROOT, OUT } from './harness.mjs';

const now = new Date().toISOString();
const S = (id, user_id, entry_date, text) => ({ id, user_id, entry_date, text, created_at: now, updated_at: now });

// David (u1) führt seit über drei Jahren ein privates Tagebuch: mehr Einträge, als der Server pro Abruf liefert.
const PRIVATE_COUNT = 1240;
const entries = [];
for (let i = 0; i < PRIVATE_COUNT; i++) {
  entries.push({ id: 'e' + String(i).padStart(5, '0'), user_id: 'u1', entry_date: iso(-i), best_of_day: 'Eintrag ' + i,
    lotta: i % 2 ? 'Lotta ' + i : null, thea: null, mood: ['happy', 'neutral', 'sad'][i % 3],
    photo_path: [5, 40, 1100].includes(i) ? `u1/foto-${i}.jpg` : null });
}
// Weiter zurück nur einzelne Tage: vor 5 Jahren exakt heute, vor 6 Jahren nur am Tag daneben
const day5 = isoYearsAgo(5), d6 = new Date(isoYearsAgo(6) + 'T12:00:00'); d6.setDate(d6.getDate() + 1);
const near6 = `${d6.getFullYear()}-${String(d6.getMonth() + 1).padStart(2, '0')}-${String(d6.getDate()).padStart(2, '0')}`;
entries.push({ id: 'alt5', user_id: 'u1', entry_date: day5, best_of_day: 'Genau heute vor fünf Jahren', lotta: 'Lotta krabbelt', thea: null, mood: 'happy', photo_path: null });
entries.push({ id: 'alt6', user_id: 'u1', entry_date: near6, best_of_day: 'Nur knapp daneben', lotta: null, thea: null, mood: 'happy', photo_path: null });
const ALL_COUNT = PRIVATE_COUNT + 2;
entries.push({ id: 'x1', user_id: 'u3', entry_date: iso(0), best_of_day: 'FREMD privat', lotta: null, thea: null, mood: 'happy', photo_path: null });

const DB = {
  profiles: [
    { id: 'u1', settings: { field1Label: 'Lotta', field2Label: 'Thea', field1Enabled: true, field2Enabled: true, accent: 'red', design: 2, onboarded: true } },
    { id: 'u2', settings: {} }, { id: 'u9', settings: {} }
  ],
  entries,
  partnerships: [
    { user_id: 'u1', partner_id: 'u2', partner_name: 'Hanna', shared_only: false },
    { user_id: 'u2', partner_id: 'u1', partner_name: 'David', shared_only: true }
  ],
  shared_entries: [
    S('s1', 'u1', iso(0), 'Kaffee auf dem Balkon, bevor alle wach waren.'),
    S('s2', 'u2', iso(-1), 'Die Kinder haben zusammen gekocht, ganz ohne Streit.'),
    S('s3', 'u1', iso(-1), 'Erster Abend am Kamin in diesem Herbst.'),
    S('s4', 'u1', iso(-2), 'Mittagessen draußen in der Sonne.'),
    S('s5', 'u3', iso(0), 'FREMD darf nie sichtbar sein'),
    S('s6', 'u1', isoYearsAgo(1), 'Vor einem Jahr: erster Schnee.'),
    S('s7', 'u2', isoYearsAgo(1), 'Vor einem Jahr: Plätzchen gebacken.'),
    S('s8', 'u2', isoYearsAgo(2), 'Vor zwei Jahren: Laternenumzug.')
  ],
  entry_likes: [{ entry_id: 's3', user_id: 'u2', created_at: now }],
  push_subscriptions: [], nudges: []
};

const { server, url } = await startServer();
const browser = await launch();
const open = makeOpen(browser, url, DB);
const { check, finish } = reporter();
const allErrors = [];
const vis = (page, sel) => page.locator(sel).first().isVisible();
const txt = (page, sel) => page.locator(sel).first().innerText();
const toast = (page) => page.locator('#toast').innerText();
const ev = (page, fn, arg) => page.evaluate(fn, arg);
const settle = (page, ms = 250) => page.waitForTimeout(ms);
async function done({ ctx, errors }, label) { allErrors.push(...errors.map(e => label + ' ' + e)); await ctx.close(); }
async function download(page, action, name) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), action()]);
  const file = path.join(OUT, name);
  await dl.saveAs(file);
  return { file, suggested: dl.suggestedFilename() };
}

// ---------- Quelltext: feste Versionen der Bibliotheken ----------
{
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const cdn = [...html.matchAll(/https:\/\/cdn\.jsdelivr\.net\/npm\/[^'"\s]+/g)].map(m => m[0]);
  await check('Alle Bibliotheken haben eine feste Version', () => cdn.length >= 4 && cdn.every(u => /@\d+\.\d+\.\d+/.test(u)));
  await check('Service Worker sichert dieselben Bibliotheks-Adressen wie die App lädt', () =>
    [...sw.matchAll(/https:\/\/cdn\.jsdelivr\.net\/npm\/[^'"\s]+/g)].every(m => html.includes(m[0])));
}

// ---------- Privates Tagebuch: nichts darf verloren gehen ----------
{
  const s = await open('u1'); const { page } = s;
  await settle(page, 600);
  await check('Alle 1242 Einträge geladen, obwohl der Server höchstens 1000 pro Abruf liefert', async () =>
    (await ev(page, () => allEntriesCache.length)) === ALL_COUNT);
  await check('Der älteste Eintrag ist dabei', async () =>
    await ev(page, (d) => allEntriesCache.some(e => e.entry_date === d), near6));
  await check('Fremde private Einträge sind nicht dabei', async () => !(await ev(page, () => allEntriesCache.some(e => e.user_id !== 'u1'))));
  await check('Reiter: Wir zwei zuerst, „Tagebuch“ statt „Heute“, David startet im Tagebuch', async () =>
    (await page.locator('.tabbar .tab-btn').first().getAttribute('id')) === 'tabbtn-wir' &&
    (await txt(page, '#tabbtn-heute')).trim() === 'Tagebuch' && await vis(page, '#tab-heute'));
  await check('„An diesem Tag“: zuerst die neuesten drei Jahre, Rest hinter einem Knopf', async () =>
    (await page.locator('.otd-row').count()) === 3 && (await txt(page, '.otd-year')) === String(new Date().getFullYear() - 1) &&
    (await txt(page, '#onThisDayMore')) === 'Alle 4 Jahre anzeigen');
  await page.click('#onThisDayMore'); await settle(page, 150);
  await check('Alle Jahre: vor 5 Jahren exakt heute ist dabei, der Tag daneben nicht', async () => {
    const t = await txt(page, '#onThisDayContent');
    return (await page.locator('.otd-row').count()) === 4 && t.includes('Vor 5 Jahren') && !t.includes('Vor 4 Jahren') && !t.includes('knapp daneben');
  });
  await page.locator('.otd-row').last().click(); await settle(page, 450);
  await check('Tipp öffnet den ganzen Eintrag mit Lotta', async () =>
    (await page.locator('#detailSheet.open').count()) === 1 && (await txt(page, '#detailBody')).includes('Lotta krabbelt'));
  await page.click('#detailCloseBtn'); await settle(page, 400);
  await check('Datumskacheln im Tagebuch zeigen heute', async () =>
    (await page.locator('#editorTiles .wir-tile').allInnerTexts())[1] === String(new Date().getDate()));

  await page.click('#tabbtn-statistik'); await settle(page, 400);
  await check('Statistik zählt alle Einträge', async () => (await txt(page, '#statTotal')).trim() === String(ALL_COUNT));
  await page.click('#tabbtn-verlauf'); await settle(page, 400);
  await check('Verlauf: Monatsüberschrift und Tageskachel', async () =>
    (await page.locator('.month-head').count()) >= 1 && (await page.locator('.entry-card .entry-day-num').count()) >= 10);
  await page.locator('.entry-card').first().click(); await settle(page, 450);
  await check('Detailansicht öffnet mit Datumskacheln', async () =>
    (await page.locator('#detailSheet.open').count()) === 1 && (await page.locator('#detailTiles .wir-tile').count()) === 4);
  await page.click('#detailCloseBtn'); await settle(page, 400);

  // Backup
  await page.click('#tabbtn-mehr'); await settle(page);
  await page.click('#exportTriggerBtn'); await settle(page);
  const x = await download(page, () => page.click('#exportXlsxBtn'), 'journal.xlsx');
  const rows = XLSX.utils.sheet_to_json(XLSX.readFile(x.file).Sheets['Journal']);
  await check('Excel-Backup enthält alle 1242 Einträge', () => rows.length === ALL_COUNT);
  await check('Excel-Backup nennt die Foto-Datei zum Eintrag', () =>
    rows.filter(r => r.photo).length === 3 && rows.find(r => r.entry_date === iso(-5)).photo === iso(-5) + '.jpg');
  await settle(page, 300);
  await check('Meldung nennt die Zahl der gesicherten Einträge', async () => (await toast(page)).includes('1242 Einträge'));

  await page.click('#exportTriggerBtn'); await settle(page);
  const z = await download(page, () => page.click('#exportPhotosBtn'), 'fotos.zip');
  const zip = await JSZip.loadAsync(fs.readFileSync(z.file));
  await check('Foto-Backup: ZIP mit allen drei Fotos, benannt nach Datum', () =>
    /^Journal_Fotos_\d{4}-\d{2}-\d{2}\.zip$/.test(z.suggested) && Object.keys(zip.files).sort().join() ===
      [iso(-5), iso(-40), iso(-1100)].map(d => d + '.jpg').sort().join());

  await ev(page, () => { window.__missingPhotos = ['u1/foto-40.jpg']; });
  await page.click('#exportTriggerBtn'); await settle(page);
  await download(page, () => page.click('#exportPhotosBtn'), 'fotos-luecke.zip');
  await settle(page, 300);
  await check('Foto-Backup warnt, wenn ein Foto fehlt', async () => (await toast(page)).includes('1 von 3 Fotos fehlen'));

  await ev(page, () => { window.__offline = true; });
  await page.click('#exportTriggerBtn'); await settle(page);
  await download(page, () => page.click('#exportCsvBtn'), 'journal-offline.csv');
  await settle(page, 300);
  await check('Backup ohne Verbindung warnt, statt Vollständigkeit vorzutäuschen', async () => (await toast(page)).includes('Keine Verbindung'));
  await ev(page, () => { window.__offline = false; });

  // Einstellungen
  await check('Mehr zeigt für David alle Bereiche', async () => await vis(page, '#openSettingsBtn') && await vis(page, '#deleteAllBtn'));
  await page.click('#mehrThemeSeg [data-theme="dark"]'); await settle(page, 150);
  await check('Erscheinungsbild lässt sich auf Dunkel stellen', async () =>
    await ev(page, () => document.body.classList.contains('dark-mode') && localStorage.getItem('theme') === 'dark'));
  await page.click('#mehrThemeSeg [data-theme="light"]');
  await page.selectOption('#reminderHour', '21'); await settle(page, 900);
  await check('Uhrzeit der Erinnerung wird gespeichert, auch in Supabase', async () =>
    (await ev(page, () => window.__db.profiles.find(p => p.id === 'u1').settings.reminderHour)) === 21 && (await toast(page)).includes('21 Uhr'));
  await page.click('#changePasswordBtn'); await settle(page);
  await page.fill('#newPassword', 'neues123'); await page.fill('#confirmPassword', 'neues123');
  await page.click('#setPasswordBtn'); await settle(page, 300);
  await check('Passwort ändern funktioniert aus „Mehr“', async () => !(await vis(page, '#recoveryModal')) && (await toast(page)).includes('Passwort gesetzt'));
  await page.click('.setting-toggle-row .switch'); await settle(page, 300);
  await check('Code-Sperre lässt sich einrichten', async () => (await page.locator('#pinModal:not(.hidden)').count()) === 1);
  await page.click('#pinCancelBtn');
  await done(s, 'david-privat');
}

// ---------- Einstellungen überleben eine Neuinstallation ----------
{
  const s = await open('u1', { settings: null }); const { page } = s;
  await settle(page, 500);
  await check('Neuinstallation: Felder Lotta und Thea kommen aus Supabase zurück, ohne Einrichtungsdialog', async () =>
    await vis(page, '#field1Wrap') && (await txt(page, '#field1EditorLabel')) === 'Lotta' && (await txt(page, '#field2EditorLabel')) === 'Thea' &&
    !(await vis(page, '#onboardingModal')));
  await settle(page, 800);
  await check('Gespeicherte Einstellungen werden nicht mit Vorgaben überschrieben', async () =>
    (await ev(page, () => window.__db.profiles.find(p => p.id === 'u1').settings.field1Label)) === 'Lotta');
  await done(s, 'neuinstallation');
}

// ---------- Wir zwei aus Davids Sicht ----------
{
  const s = await open('u1', { query: '?tab=wir' }); const { page } = s;
  await check('?tab=wir (Tipp auf eine Benachrichtigung) öffnet Wir zwei', async () => await vis(page, '#tab-wir'));
  await check('Schalter „Ich | Hanna“, eigener Eintrag von heute', async () =>
    (await txt(page, '#wirPartnerBtn')) === 'Hanna' && (await txt(page, '#wirCard')).includes('Kaffee auf dem Balkon'));
  await check('Heute vor 1 und 2 Jahren als Knöpfe in einer Zeile', async () => {
    const t = await page.locator('#wirMemories .wir-memory').allInnerTexts();
    return t.join() === '1 Jahr,2 Jahren' && (await txt(page, '#wirMemories')).startsWith('Heute vor');
  });
  await page.locator('#wirMemories .wir-memory').first().click(); await settle(page);
  await check('Tipp springt zum Tag vor einem Jahr', async () =>
    (await txt(page, '#wirCard')).includes('erster Schnee') && (await txt(page, '#wirTodayBtn')) === 'Zu heute' && !(await vis(page, '#wirMemories')));
  await page.click('#wirTodayBtn'); await settle(page);

  // Erinnern
  await page.click('#wirPartnerBtn'); await settle(page);
  await check('Hanna hat heute nichts geschrieben: Knopf „Hanna erinnern“', async () => (await txt(page, '#wirCard [data-wir-nudge]')).includes('Hanna erinnern'));
  await check('Fremde Einträge sind nie sichtbar', async () => !(await ev(page, () => document.body.innerText.includes('FREMD'))));
  await page.click('#wirCard [data-wir-nudge]'); await settle(page, 300);
  await check('Erinnern ruft die Funktion auf und zeigt „Erinnert um …“', async () => {
    const c = (await ev(page, () => window.__invokes)).at(-1);
    return c.name === 'nudge-partner' && c.body.type === 'nudge' && (await txt(page, '#wirCard')).includes('Erinnert um');
  });

  // Herz
  await page.click('#wirPrevBtn'); await settle(page);
  await check('Hannas Eintrag von gestern hat einen Herz-Knopf', async () => (await page.getAttribute('#wirCard .wir-like', 'aria-pressed')) === 'false');
  await page.click('#wirCard .wir-like'); await settle(page, 300);
  await check('Herz wird gespeichert', async () =>
    (await page.getAttribute('#wirCard .wir-like', 'aria-pressed')) === 'true' &&
    await ev(page, () => window.__db.entry_likes.some(l => l.entry_id === 's2' && l.user_id === 'u1')));
  await page.click('#wirCard .wir-like'); await settle(page, 300);
  await check('Herz lässt sich zurücknehmen', async () => !(await ev(page, () => window.__db.entry_likes.some(l => l.entry_id === 's2'))));
  await page.click('#wirCard .wir-like'); await settle(page, 300);
  await page.click('#wirMeBtn'); await settle(page);
  await check('Eigener Eintrag zeigt „Hanna gefällt das“', async () => (await txt(page, '#wirCard')).includes('Hanna gefällt das'));

  // Entwurf und neuer Eintrag (vor drei Tagen ist noch leer)
  await page.click('#wirPrevBtn'); await page.click('#wirPrevBtn'); await settle(page);
  await check('Leerer Tag bietet „Nachtragen“ an', async () => (await txt(page, '#wirCard .wir-write-btn')) === 'Nachtragen');
  await page.click('#wirCard .wir-write-btn'); await settle(page, 400);
  await check('Schreibfeld hat sofort den Fokus', async () => await ev(page, () => document.activeElement.id === 'wirText'));
  await page.fill('#wirText', 'Halb geschriebener Gedanke');
  await page.click('#wirWriteBack'); await settle(page, 400);
  await check('Zurück sichert den Text als Entwurf', async () =>
    (await toast(page)).includes('Entwurf') && (await txt(page, '#wirCard .wir-write-btn')) === 'Entwurf weiterschreiben');
  await page.reload({ waitUntil: 'load' }); await settle(page, 600);
  await page.click('#tabbtn-wir'); for (let i = 0; i < 3; i++) await page.click('#wirPrevBtn'); await settle(page);
  await page.click('#wirCard .wir-write-btn'); await settle(page, 400);
  await check('Entwurf ist nach dem Schließen der App noch da', async () => (await page.inputValue('#wirText')) === 'Halb geschriebener Gedanke');
  await ev(page, () => { window.__offline = true; });
  await page.click('#wirSaveBtn'); await settle(page, 300);
  await check('Speichern ohne Verbindung: Hinweis, Text bleibt als Entwurf', async () =>
    (await toast(page)).includes('bleibt als Entwurf') && await vis(page, '#wirWrite') &&
    await ev(page, () => localStorage.getItem('wir_draft_v1_u1').includes('Halb geschriebener')));
  await ev(page, () => { window.__offline = false; });
  await page.fill('#wirText', 'Fertiger Gedanke');
  await page.click('#wirSaveBtn'); await settle(page, 400);
  await check('Speichern legt den Eintrag am richtigen Tag an und löscht den Entwurf', async () =>
    await ev(page, (d) => window.__db.shared_entries.some(r => r.user_id === 'u1' && r.entry_date === d && r.text === 'Fertiger Gedanke') &&
      localStorage.getItem('wir_draft_v1_u1') === '{}', iso(-3)));
  await check('Neuer Eintrag meldet „hat geschrieben“ an Hanna', async () => {
    const c = (await ev(page, () => window.__invokes)).at(-1);
    return c.name === 'nudge-partner' && c.body.type === 'wrote' && c.body.entry_date === iso(-3);
  });
  await page.click('#wirCard .wir-edit'); await settle(page, 400);
  await page.fill('#wirText', 'Fertiger Gedanke, verbessert');
  await page.click('#wirSaveBtn'); await settle(page, 400);
  await check('Bearbeiten ändert den Text, ohne Hanna erneut zu benachrichtigen', async () =>
    (await txt(page, '#wirCard')).includes('verbessert') && (await ev(page, () => window.__invokes.filter(c => c.body.type === 'wrote').length)) === 1);
  await check('Das private Tagebuch bleibt unberührt', async () => (await ev(page, () => window.__db.entries.filter(e => e.user_id === 'u1').length)) === ALL_COUNT);
  await page.click('#wirCard .wir-edit'); await settle(page, 400);
  await page.fill('#wirText', ''); await page.click('#wirSaveBtn'); await settle(page, 400);
  await check('Leeren löscht den Eintrag', async () => !(await ev(page, (d) => window.__db.shared_entries.some(r => r.user_id === 'u1' && r.entry_date === d), iso(-3))));
  await page.click('#toastUndoBtn'); await settle(page, 400);
  await check('Rückgängig stellt ihn wieder her', async () => (await txt(page, '#wirCard')).includes('verbessert'));

  // Verlauf
  await page.click('#wirTodayBtn'); await page.click('#wirHistoryBtn'); await settle(page, 450);
  await check('Unser Verlauf: nach Tagen gruppiert, neuester zuerst', async () => {
    const h = await page.locator('.wir-day h3').allInnerTexts();
    return (await txt(page, '#wirHistTitle')) === 'Unser Verlauf' && h[0] === 'Heute' && h[1] === 'Gestern';
  });
  await check('Fehlender Eintrag als Platzhalter, Herz am Eintrag sichtbar', async () =>
    (await page.locator('.wir-day').first().locator('.is-missing').innerText()).includes('Kein Eintrag an diesem Tag') &&
    (await page.locator('.wir-bubble-heart').count()) === 2);
  await page.click('#wirChips button[data-who="partner"]'); await settle(page, 150);
  await check('Filter „Hanna“ zeigt nur Hannas Einträge', async () =>
    (await page.locator('.wir-bubble').count()) === 3 && (await page.locator('.wir-bubble:not(.is-partner)').count()) === 0);
  await page.click('#wirChips button[data-who="both"]');
  await page.fill('#wirSearch', 'kamin'); await settle(page, 150);
  await check('Suche findet den Treffer', async () => (await page.locator('.wir-bubble').count()) === 1);
  await page.fill('#wirSearch', '');
  await page.locator('.wir-bubble.is-partner:not(.is-missing)').first().click(); await settle(page, 450);
  await check('Tipp auf einen Eintrag springt zu Tag und Person', async () =>
    !(await vis(page, '#wirHistory')) && (await page.getAttribute('#wirPartnerBtn', 'aria-pressed')) === 'true' && (await txt(page, '#wirCard')).includes('Kinder'));

  // Jahresrückblick
  await ev(page, () => { window.print = () => { window.__printed = document.getElementById('printRoot').innerText; }; });
  await page.click('#wirHistoryBtn'); await settle(page, 450);
  await check('Verlauf führt zum Jahresrückblick', async () => /^Euer Jahr \d{4}$/.test((await txt(page, '#wirYearBtn')).trim()));
  await page.click('#wirYearBtn'); await settle(page, 450);
  const last = String(new Date().getFullYear() - 1);
  await page.click(`#wirYearChips [data-year="${last}"]`); await settle(page, 150);
  await check('Rückblick auf das letzte Jahr stimmt mit den Einträgen überein', async () => {
    const exp = await ev(page, (y) => {
      const r = window.__db.shared_entries.filter(e => e.entry_date.startsWith(y) && e.user_id !== 'u3');
      const mine = new Set(r.filter(e => e.user_id === 'u1').map(e => e.entry_date));
      return { n: r.length, mine: mine.size, both: r.filter(e => e.user_id === 'u2' && mine.has(e.entry_date)).length };
    }, last);
    const st = await page.locator('.wir-year-stat b').allInnerTexts();
    return exp.n >= 2 && exp.both >= 1 && (await txt(page, '.wir-year-num')) === String(exp.n) && st[0] === String(exp.mine) && st[1] === String(exp.n - exp.mine) && st[2] === String(exp.both);
  });
  await page.click('#wirYearPdf'); await settle(page, 600);
  await check('PDF enthält beide Einträge des Jahres und nichts Fremdes', async () => {
    const t = await ev(page, () => document.getElementById('printRoot').textContent);
    return (await ev(page, () => window.__printed !== undefined)) && t.includes('erster Schnee') && t.includes('Plätzchen gebacken') && !t.includes('Laternenumzug') && !t.includes('FREMD');
  });
  await page.emulateMedia({ media: 'print' });
  await check('PDF hat weißen Hintergrund und läuft über mehrere Seiten', async () => await ev(page, () =>
    getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)' && getComputedStyle(document.body, '::before').display === 'none' &&
    getComputedStyle(document.documentElement).overflowY === 'visible'));
  await page.emulateMedia({ media: null });
  await page.locator('#wirYearPicks .wir-bubble').first().click(); await settle(page, 450);
  await check('Tipp auf einen Moment springt zu dem Tag', async () => !(await vis(page, '#wirYear')) && (await txt(page, '#wirTodayBtn')) === 'Zu heute');

  // Backup
  await page.click('#tabbtn-mehr'); await settle(page);
  const x = await download(page, () => page.click('#wirExportBtn'), 'wir.xlsx');
  const wb = XLSX.readFile(x.file);
  const all = XLSX.utils.sheet_to_json(wb.Sheets['Alle Einträge']);
  await check('Wir-zwei-Backup: zwei Blätter, alle Einträge, Herz vermerkt, nichts Fremdes', () =>
    wb.SheetNames.join() === 'Nach Tagen,Alle Einträge' && all.length === 8 && all.filter(r => r.Herz === 'ja').length === 2 &&
    !JSON.stringify(all).includes('FREMD'));
  await done(s, 'david-wir');
}

// ---------- Hanna: sieht nur Wir zwei ----------
{
  const s = await open('u2', { settings: { onboarded: false }, welcomeSeen: false }); const { page } = s;
  await check('Hanna startet auf Wir zwei mit Begrüßung, ohne Einrichtungsdialog', async () =>
    await vis(page, '#tab-wir') && await vis(page, '#wirWelcome') && (await txt(page, '#wirWelcomePartner')).includes('„David“') && !(await vis(page, '#onboardingModal')));
  await page.click('#wirWelcomeBtn'); await settle(page);
  await check('Hanna sieht nur die Reiter Wir zwei und Mehr', async () => {
    const v = []; for (const id of ['wir', 'heute', 'verlauf', 'statistik', 'mehr']) v.push(await vis(page, '#tabbtn-' + id));
    return v.join() === 'true,false,false,false,true';
  });
  await check('Hanna hat heute nichts geschrieben: „Jetzt schreiben“', async () => (await txt(page, '#wirCard .wir-write-btn')) === 'Jetzt schreiben');
  await page.click('#wirPartnerBtn'); await settle(page);
  await check('Hanna sieht Davids Eintrag, aber keinen Erinnern-Knopf', async () =>
    (await txt(page, '#wirCard')).includes('Kaffee') && (await page.locator('#wirCard [data-wir-nudge]').count()) === 0);
  await check('Hanna sieht nichts aus Davids privatem Tagebuch', async () =>
    !(await ev(page, () => document.body.innerText.includes('Eintrag 0'))) && (await ev(page, () => allEntriesCache.length)) === 0);
  await page.click('#tabbtn-mehr'); await settle(page);
  await check('Mehr für Hanna: Benachrichtigungen, Backup, Passwort, Abmelden, aber keine privaten Werkzeuge', async () =>
    await vis(page, '#reminderHour') && await vis(page, '#wirExportBtn') && await vis(page, '#changePasswordBtn') && await vis(page, '#logoutBtn') &&
    !(await vis(page, '#openSettingsBtn')) && !(await vis(page, '#exportTriggerBtn')) && !(await vis(page, '#deleteAllBtn')));
  await page.reload({ waitUntil: 'load' }); await settle(page, 600);
  await check('Begrüßung erscheint nur einmal', async () => !(await vis(page, '#wirWelcome')));
  await done(s, 'hanna');
}
{
  const s = await open('u2', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  const { page } = s;
  await page.click('#tabbtn-mehr'); await settle(page);
  await page.click('#reminderToggle + .slider'); await settle(page, 300);
  await check('iPhone in Safari: Hinweis auf den Home-Bildschirm, Schalter bleibt aus', async () =>
    (await toast(page)).includes('Home-Bildschirm') && !(await page.isChecked('#reminderToggle')));
  await done(s, 'hanna-iphone');
}

// ---------- Morgens und abends schreiben: nichts wird überschrieben ----------
{
  const small = { ...DB, entries: [] };
  const s = await open('u1', { db: small }); const { page } = s;
  const row = (d) => ev(page, (x) => window.__db.entries.find(e => e.user_id === 'u1' && e.entry_date === x), d);
  const save = async () => { await page.click('#saveBtn'); await settle(page, 450); };
  await check('Neuer Tag: kein Hinweis, Knopf heißt „Speichern“', async () => !(await vis(page, '#existingEntry')) && (await txt(page, '#saveBtn')).trim() === 'Speichern');
  await page.fill('#bestOfDay', 'Morgens: Frühstück im Bett'); await page.fill('#lotta', 'Lotta malt'); await page.click('.mood-btn[data-mood="happy"]');
  await save();
  await check('Danach steht der Morgen-Eintrag über den Feldern, Knopf heißt „Ergänzen“', async () =>
    (await txt(page, '#existingEntry')).includes('Heute schon geschrieben') && (await txt(page, '#existingEntry')).includes('Frühstück im Bett') &&
    (await txt(page, '#saveBtn')).trim() === 'Ergänzen' && (await page.inputValue('#bestOfDay')) === '');
  await page.fill('#bestOfDay', 'Abends: Kino zu zweit'); await page.fill('#thea', 'Thea singt');
  await save();
  await check('Abends ergänzen: beide Texte da, Lotta unverändert, Thea dazu', async () => {
    const e = await row(iso(0));
    return e.best_of_day === 'Morgens: Frühstück im Bett\n\nAbends: Kino zu zweit' && e.lotta === 'Lotta malt' && e.thea === 'Thea singt' && e.mood === 'happy' &&
      (await ev(page, () => window.__db.entries.length)) === 1;
  });
  await save();
  await check('Ohne neuen Text passiert nichts', async () => (await toast(page)).includes('schon alles gespeichert') && (await row(iso(0))).best_of_day.endsWith('zu zweit'));

  // Eintrag von einem anderen Gerät, den die App noch nicht kennt
  await ev(page, (d) => { window.__db.entries.push({ id: 'fern', user_id: 'u1', entry_date: d, best_of_day: 'Vom Computer', lotta: null, thea: null, mood: 'neutral', photo_path: null });
    const f = document.getElementById('entryDate'); f.value = d; f.dispatchEvent(new Event('change')); }, iso(-1));
  await check('Anderer Tag: Hinweis verschwindet, übernommene Stimmung auch', async () => !(await vis(page, '#existingEntry')) && (await page.locator('.mood-btn.selected').count()) === 0);
  await page.fill('#bestOfDay', 'Vom Handy'); await page.click('.mood-btn[data-mood="happy"]'); await save();
  await check('Unbekannter Eintrag vom anderen Gerät wird ergänzt, nicht ersetzt', async () => (await row(iso(-1))).best_of_day === 'Vom Computer\n\nVom Handy');

  // Bearbeiten aus dem Hinweis nimmt Getipptes mit; frühere Fassung bleibt abrufbar
  await page.fill('#bestOfDay', 'Noch ein Gedanke'); await page.click('#existingEditBtn'); await settle(page);
  await check('„Bearbeiten“ übernimmt den gerade getippten Text', async () => (await page.inputValue('#bestOfDay')).endsWith('Kino zu zweit\n\nNoch ein Gedanke') && !(await vis(page, '#existingEntry')));
  await page.fill('#bestOfDay', 'Alles gelöscht'); await save();
  await page.click('#tabbtn-verlauf'); await settle(page, 300);
  await page.locator('.entry-card').first().click(); await settle(page, 450);
  await check('Beim Bearbeiten gelöschter Text steht unter „Frühere Fassungen“', async () => {
    await page.locator('.versions summary').click();
    return (await txt(page, '.versions')).includes('Kino zu zweit');
  });
  await page.locator('.version button').first().click(); await settle(page, 500);
  await check('Früherer Text lässt sich wieder anfügen', async () => { const t = (await row(iso(0))).best_of_day; return t.startsWith('Alles gelöscht') && t.includes('Frühstück im Bett') && t.includes('Kino zu zweit'); });
  await page.click('#detailCloseBtn'); await settle(page, 400);

  // Foto: das alte wird nie ohne Rückfrage ersetzt
  await ev(page, (d) => { window.__db.entries.find(e => e.entry_date === d).photo_path = 'u1/alt.jpg'; }, iso(0));
  await page.click('#tabbtn-heute');
  await page.setInputFiles('#photoInput', { name: 'neu.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ROOT, 'icon-192.png')) }); await settle(page, 400);
  let asked = ''; page.once('dialog', d => { asked = d.message(); d.dismiss(); });
  await save();
  await check('Zweites Foto am selben Tag: Rückfrage, bei „Abbrechen“ bleibt das alte', async () => asked.includes('schon ein Foto') && (await row(iso(0))).photo_path === 'u1/alt.jpg');
  await done(s, 'ergaenzen');
}
{
  const s = await open('u1', { query: '?tab=wir' }); const { page } = s;
  await page.click('#wirPrevBtn'); await page.click('#wirPrevBtn'); await page.click('#wirPrevBtn'); await settle(page);
  await ev(page, (d) => window.__db.shared_entries.push({ id: 'fern2', user_id: 'u1', entry_date: d, text: 'Schon vom Computer', created_at: '', updated_at: '' }), iso(-3));
  await page.click('#wirCard .wir-write-btn'); await page.fill('#wirText', 'Vom Handy'); await page.click('#wirSaveBtn'); await settle(page, 400);
  await check('Wir zwei: vorhandener Text vom anderen Gerät wird gezeigt statt ersetzt', async () =>
    (await page.inputValue('#wirText')) === 'Schon vom Computer\n\nVom Handy' && (await ev(page, () => window.__db.shared_entries.find(e => e.id === 'fern2').text)) === 'Schon vom Computer');
  await page.click('#wirSaveBtn'); await settle(page, 400);
  await check('Wir zwei: nach erneutem Speichern stehen beide Texte da', async () => (await ev(page, () => window.__db.shared_entries.find(e => e.id === 'fern2').text)) === 'Schon vom Computer\n\nVom Handy');
  await done(s, 'wir-ergaenzen');
}

// ---------- Automatisches Backup: Einrichtung und Status ----------
{
  const s = await open('u1'); const { page } = s;
  await page.click('#tabbtn-mehr'); await settle(page);
  await check('Automatisches Backup: zuerst „Noch nicht eingerichtet“', async () => (await txt(page, '#autoBackupStatus')).includes('Noch nicht eingerichtet'));
  await page.click('#autoBackupBtn'); await page.click('#autoBackupCopy'); await settle(page, 400);
  await check('Kopiertes Skript enthält Adresse, Schlüssel und eigene Mail, entspricht sonst der Datei im Repo', async () => {
    const got = await ev(page, () => navigator.clipboard.readText());
    const src = fs.readFileSync(path.join(ROOT, 'supabase/google-drive-backup.gs'), 'utf8');
    return got === src.replace('__URL__', 'https://gaosbiyccwawuzfjagvm.supabase.co/functions/v1/backup-export').replace('__TOKEN__', 'ab'.repeat(32)).replace('__EMAIL__', 'u1@example.org');
  });
  await page.click('#autoBackupClose');
  await check('Danach: wartet auf Google', async () => (await txt(page, '#autoBackupStatus')).includes('noch nicht gemeldet'));
  await done(s, 'backup-einrichten');
}
{
  const ago = (d) => new Date(Date.now() - d * 86400000).toISOString();
  const a = await open('u1', { local: { __backup: JSON.stringify({ created_at: ago(30), last_success_at: ago(14), entries: 1084, photos: 18 }) } });
  await check('Laufendes Backup: Datum und Zahlen, kein monatlicher Hinweis', async () =>
    (await a.page.locator('#autoBackupStatus').textContent()).includes('1084 Einträge, 18 Fotos') && !(await vis(a.page, '#reminderBox')));
  await done(a, 'backup-ok');
  const b = await open('u1', { local: { __backup: JSON.stringify({ created_at: ago(30), last_success_at: ago(17), entries: 1, photos: 0 }) } });
  await check('Ausgebliebenes Backup wird auf der Startseite gemeldet', async () =>
    (await txt(b.page, '#reminderBox')).includes('läuft nicht mehr') && (await b.page.locator('#autoBackupStatus.is-late').count()) === 1);
  await done(b, 'backup-spaet');
  const h = await open('u2'); await h.page.click('#tabbtn-mehr'); await settle(h.page);
  await check('Hanna sieht das automatische Backup nicht', async () => !(await vis(h.page, '.auto-backup')));
  await done(h, 'backup-hanna');
}

// ---------- Google-Skript gegen ein nachgebautes Google Drive ----------
{
  const src = fs.readFileSync(path.join(ROOT, 'supabase/google-drive-backup.gs'), 'utf8');
  const folder = (name) => ({ name, files: [], subs: [],
    getFoldersByName(n) { const f = this.subs.filter(x => x.name === n); return { hasNext: () => f.length > 0, next: () => f.shift() }; },
    createFolder(n) { const f = folder(n); this.subs.push(f); return f; },
    getUrl: () => 'https://drive.example/ordner',
    getFiles() { const l = [...this.files]; return { hasNext: () => l.length > 0, next: () => { const n = l.shift(); return { getName: () => n }; } }; },
    createFile(a) { this.files.push(typeof a === 'string' ? a : a.name); } });
  const root = folder('root'); let weeks = 0; const mails = []; let calls = [], triggers = [], failPhoto = false;
  const photos = [{ path: 'u/1.jpg', name: '2026-01-01_1.jpg' }, { path: 'u/2.jpg', name: '2026-02-02_2.jpg' }];
  const env = {
    DriveApp: { getRootFolder: () => root },
    Utilities: { formatDate: () => '2026-12-27_05-00' },
    ScriptApp: { WeekDay: { SUNDAY: 'SO' }, getProjectTriggers: () => [...triggers], deleteTrigger: (t) => { triggers = triggers.filter(x => x !== t); },
      newTrigger: (fn) => { const b = { timeBased: () => b, everyWeeks: (n) => { weeks = n; return b; }, onWeekDay: () => b, atHour: () => b, create: () => { triggers.push({ getHandlerFunction: () => fn }); } }; return b; } },
    UrlFetchApp: { fetch: (u, o) => { const a = JSON.parse(o.payload); calls.push(a);
      const code = failPhoto && a.action === 'photo' ? 502 : 200;
      return { getResponseCode: () => code, getContentText: () => JSON.stringify({ entries: [1, 2], shared_entries: [3], photos }), getBlob: () => ({ setName: (n) => ({ name: n }) }) }; } },
    MailApp: { sendEmail: (m) => mails.push(m) },
    console: { log() {} }
  };
  const { einrichten, backup } = new Function(...Object.keys(env), src + '\nreturn { einrichten, backup };')(...Object.values(env));
  failPhoto = true; let threw = false;
  try { einrichten(); } catch (e) { threw = true; }
  await check('Google-Skript: scheitert ein Foto, meldet es keinen Erfolg', () => threw && !calls.some(c => c.action === 'done') && mails.length === 0);
  failPhoto = false; calls = []; einrichten();
  const dir = root.subs[0], fotos = dir.subs[0];
  await check('Google-Skript: Excel, Daten und alle Fotos in einem Ordner, genau ein Plan alle zwei Wochen', () =>
    weeks === 2 &&
    root.subs.length === 1 && triggers.length === 1 && fotos.files.length === 2 && dir.files.includes('Tagebuch_2026-12-27_05-00.xlsx') &&
    calls.at(-1).action === 'done' && calls.at(-1).entries === 3 && calls.at(-1).photos === 2);
  await check('Google-Skript: genau eine Mail mit der Excel-Datei, Zahlen und Ordner-Link', () =>
    mails.length === 1 && mails[0].attachments.length === 1 && mails[0].attachments[0].name === 'Tagebuch_2026-12-27_05-00.xlsx' &&
    mails[0].body.includes('2 Einträge im Tagebuch') && mails[0].body.includes('drive.example'));
  calls = []; photos.push({ path: 'u/3.jpg', name: '2026-03-03_3.jpg' }); backup();
  await check('Google-Skript: beim nächsten Mal nur das neue Foto', () => calls.filter(c => c.action === 'photo').length === 1 && fotos.files.length === 3);
}

// ---------- Neue, noch nicht verknüpfte Person ----------
{
  const s = await open('u9', { settings: { onboarded: false }, welcomeSeen: false }); const { page } = s;
  await check('Unverknüpft ohne Tagebuch: nur Wir zwei, Begrüßung ohne Namen', async () =>
    await vis(page, '#tab-wir') && !(await vis(page, '#tabbtn-heute')) && (await txt(page, '#wirWelcomePartner')).includes('Sobald ihr verbunden seid'));
  await page.click('#wirWelcomeBtn'); await settle(page);
  await check('Unverknüpft: kein Partner-Schalter, Hinweis sichtbar', async () => !(await vis(page, '#wirPartnerBtn')) && await vis(page, '#wirNote'));
  await done(s, 'unverknuepft');
}

// ---------- Anmelden und Registrieren ----------
{
  const s = await open(null); const { page } = s;
  await check('App nutzt den neuen öffentlichen Supabase-Schlüssel', async () => /^sb_publishable_/.test(await ev(page, () => window.__clientKey)));
  await page.fill('#authEmail', 'x@example.org'); await page.fill('#authPassword', 'falsch1');
  await ev(page, () => { window.__signinResult = { data: {}, error: { message: 'Invalid login credentials', code: 'invalid_credentials' } }; });
  await page.click('#loginBtn'); await settle(page, 300);
  await check('Falsches Passwort: verständliche Meldung', async () => (await toast(page)).includes('E-Mail oder Passwort stimmt nicht'));
  await done(s, 'anmelden');
}
{
  const s = await open(null, { query: '?registrieren' }); const { page } = s;
  await check('?registrieren öffnet direkt „Account erstellen“', async () => (await txt(page, '#loginBtn')) === 'Account erstellen' && await vis(page, '#pwHint'));
  await page.fill('#authEmail', 'neu@example.org'); await page.fill('#authPassword', '123');
  await page.click('#loginBtn'); await settle(page, 200);
  await check('Zu kurzes Passwort wird abgefangen', async () => (await toast(page)).includes('mindestens 6') && !(await ev(page, () => !!window.__signup)));
  await page.fill('#authPassword', 'geheim123'); await page.click('#loginBtn'); await settle(page, 300);
  await check('Registrierung zeigt „Fast geschafft“ mit der Adresse', async () =>
    (await ev(page, () => window.__signup.email)) === 'neu@example.org' && await vis(page, '#authSent') && (await txt(page, '#authSentEmail')) === 'neu@example.org');
  await page.click('#authResendBtn'); await settle(page, 200);
  await check('Bestätigungsmail lässt sich erneut senden', async () => (await ev(page, () => window.__resend && window.__resend.email)) === 'neu@example.org');
  await done(s, 'registrieren');
}
{
  const s = await open(null, { query: '#error=access_denied&error_code=otp_expired&error_description=x' }); const { page } = s;
  await check('Abgelaufener Link: verständlicher Hinweis', async () => (await toast(page)).includes('abgelaufen'));
  await done(s, 'link');
}

await check('Keine JavaScript-Fehler in allen Durchläufen', () => { if (allErrors.length) console.log(allErrors.join('\n')); return allErrors.length === 0; });
const bad = finish();
await browser.close(); server.close();
process.exit(bad ? 1 : 0);
