// Das Beste des Tages: automatisches Backup nach Google Drive und per Mail
//
// Einrichten: oben "einrichten" auswählen und auf "Ausführen" tippen. Danach läuft
// das Backup alle zwei Wochen am Sonntag früh von selbst: Daten, Excel und Fotos in
// Google Drive, die Excel-Datei zusätzlich per Mail. Es wird nie etwas gelöscht.
// Der Schlüssel unten öffnet dein Tagebuch: dieses Skript bitte mit niemandem teilen.

const ADRESSE = '__URL__';
const SCHLUESSEL = '__TOKEN__';
const MAIL_AN = '__EMAIL__';
const ORDNER = 'Das Beste des Tages Backup';

function einrichten() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'backup')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('backup').timeBased().everyWeeks(2).onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(5).create();
  backup();
}

function backup() {
  const start = Date.now();
  const ordner = ordnerHolen_(DriveApp.getRootFolder(), ORDNER);
  const fotoOrdner = ordnerHolen_(ordner, 'Fotos');
  const datum = Utilities.formatDate(new Date(), 'Europe/Berlin', 'yyyy-MM-dd_HH-mm');

  // 1. Vollständige Daten zum Wiederherstellen und Excel zum Lesen
  const roh = abrufen_({ action: 'data' }).getContentText('UTF-8');
  const daten = JSON.parse(roh);
  ordner.createFile('Tagebuch_' + datum + '.json', roh, 'application/json');
  const excel = abrufen_({ action: 'xlsx' }).getBlob().setName('Tagebuch_' + datum + '.xlsx');
  ordner.createFile(excel);

  // 2. Nur Fotos holen, die noch nicht in Drive liegen
  const vorhanden = {};
  const dateien = fotoOrdner.getFiles();
  while (dateien.hasNext()) vorhanden[dateien.next().getName()] = true;
  let offen = 0;
  daten.photos.forEach(foto => {
    if (vorhanden[foto.name]) return;
    if (Date.now() - start > 4 * 60 * 1000) { offen++; return; }  // Google erlaubt 6 Minuten
    fotoOrdner.createFile(abrufen_({ action: 'photo', path: foto.path }).getBlob().setName(foto.name));
  });
  if (offen) throw new Error(offen + ' Fotos fehlen noch. Bitte "backup" noch einmal ausführen.');

  // 3. Erst wenn alles in Drive liegt, der App Bescheid geben
  const anzahl = daten.entries.length + daten.shared_entries.length;
  abrufen_({ action: 'done', entries: anzahl, photos: daten.photos.length });

  // 4. Excel-Datei als zweite, unabhängige Kopie per Mail
  if (MAIL_AN) {
    MailApp.sendEmail({
      to: MAIL_AN, name: 'Das Beste des Tages',
      subject: 'Backup vom ' + Utilities.formatDate(new Date(), 'Europe/Berlin', 'dd.MM.yyyy'),
      body: 'Im Anhang liegt dein Tagebuch als Excel-Datei.\n\n'
        + daten.entries.length + ' Einträge im Tagebuch\n' + daten.shared_entries.length + ' Einträge bei "Wir zwei"\n\n'
        + 'Die Fotos liegen in Google Drive im Ordner "' + ORDNER + '":\n' + ordner.getUrl()
        + '\n\nDie nächste Sicherung kommt in zwei Wochen.',
      attachments: [excel]
    });
  }
  console.log('Fertig: ' + anzahl + ' Einträge und ' + daten.photos.length + ' Fotos gesichert.');
}

function abrufen_(auftrag) {
  const antwort = UrlFetchApp.fetch(ADRESSE, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(auftrag),
    headers: { 'x-backup-token': SCHLUESSEL }, muteHttpExceptions: true
  });
  const code = antwort.getResponseCode();
  if (code === 403) throw new Error('Der Schlüssel gilt nicht mehr. Bitte in der App unter Mehr > Backup ein neues Skript kopieren.');
  if (code !== 200) throw new Error('Backup fehlgeschlagen (' + auftrag.action + ', Code ' + code + ').');
  return antwort;
}

function ordnerHolen_(eltern, name) {
  const treffer = eltern.getFoldersByName(name);
  return treffer.hasNext() ? treffer.next() : eltern.createFolder(name);
}
