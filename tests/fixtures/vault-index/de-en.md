---
aliases:
  - Datenplattform
  - Lake House
tags: [architecture, data/storage]
summary: Ein Überblick über das Lakehouse-Muster
owner: Anna
---

Diese Notiz beschreibt das Muster. Siehe [[Data Mesh|das Mesh]] und [[Lakehouse]].

# Konzepte

## Vorteile

Offene Formate und ein Speicher für alle. %%intern: noch prüfen%% Details in [[Delta Lake#Transaktionen]].

<!-- Entwurf, nicht veröffentlichen -->

![[diagram.png]]

![[Handbuch.pdf]]

# Betrieb

## Notizen

Erste Notiz zum Betrieb.

## Notizen

Zweite Notiz zum Betrieb.

# Leer

![[nur-ein-bild.png]]

%%nur ein Kommentar%%

# Ebenen

### Übersprungen

A level was skipped here.

#### Vier

Level four text.

##### Fünf

Level five text.

###### Sechs

Level six text.

# Lang

Ein Lakehouse verbindet die günstige Speicherung eines Data Lake mit den Garantien eines Data Warehouse. Die Daten liegen in offenen Dateiformaten auf einem Objektspeicher, und eine Tabellenschicht darüber führt Buch über Schema, Versionen und Transaktionen. So können Berichte und maschinelles Lernen auf denselben Bestand zugreifen, ohne dass Kopien auseinanderlaufen oder nächtliche Ladeläufe die Aktualität begrenzen.

The table format records every change in a transaction log. Readers see a consistent snapshot while writers append new files, and a failed job leaves no half-written table behind. Time travel falls out of the same mechanism: an older version of the table is simply an older prefix of the log, which makes debugging a broken pipeline far less painful than before.

Die Schichtung in Bronze, Silber und Gold ist eine Konvention und keine technische Vorschrift. In der Bronzeschicht landen die Rohdaten unverändert, in der Silberschicht werden sie bereinigt und zusammengeführt, und die Goldschicht enthält die fachlich modellierten Tabellen. Wer die Schichten starr auslegt, baut schnell Kopien, die niemand mehr braucht und die trotzdem Geld kosten.

Compaction matters more than people expect. Streaming ingestion produces many tiny files, and every query then pays for opening each of them. A scheduled job rewrites the small files into larger ones and updates the log atomically, so readers never notice anything except that their queries got faster overnight.

Für die Zugriffskontrolle braucht es einen Katalog, der Tabellen, Spalten und Berechtigungen an einer Stelle verwaltet. Ohne ihn entscheidet jede Abfrageengine selbst, wer was lesen darf, und spätestens bei der zweiten Engine widersprechen sich die Regeln. Ein gemeinsamer Katalog ist deshalb oft der erste Schritt und nicht der letzte.

Ein Lakehouse verbindet die günstige Speicherung eines Data Lake mit den Garantien eines Data Warehouse. Die Daten liegen in offenen Dateiformaten auf einem Objektspeicher, und eine Tabellenschicht darüber führt Buch über Schema, Versionen und Transaktionen. So können Berichte und maschinelles Lernen auf denselben Bestand zugreifen, ohne dass Kopien auseinanderlaufen oder nächtliche Ladeläufe die Aktualität begrenzen.

The table format records every change in a transaction log. Readers see a consistent snapshot while writers append new files, and a failed job leaves no half-written table behind. Time travel falls out of the same mechanism: an older version of the table is simply an older prefix of the log, which makes debugging a broken pipeline far less painful than before.

Die Schichtung in Bronze, Silber und Gold ist eine Konvention und keine technische Vorschrift. In der Bronzeschicht landen die Rohdaten unverändert, in der Silberschicht werden sie bereinigt und zusammengeführt, und die Goldschicht enthält die fachlich modellierten Tabellen. Wer die Schichten starr auslegt, baut schnell Kopien, die niemand mehr braucht und die trotzdem Geld kosten.

Compaction matters more than people expect. Streaming ingestion produces many tiny files, and every query then pays for opening each of them. A scheduled job rewrites the small files into larger ones and updates the log atomically, so readers never notice anything except that their queries got faster overnight.

Für die Zugriffskontrolle braucht es einen Katalog, der Tabellen, Spalten und Berechtigungen an einer Stelle verwaltet. Ohne ihn entscheidet jede Abfrageengine selbst, wer was lesen darf, und spätestens bei der zweiten Engine widersprechen sich die Regeln. Ein gemeinsamer Katalog ist deshalb oft der erste Schritt und nicht der letzte.

Ein Lakehouse verbindet die günstige Speicherung eines Data Lake mit den Garantien eines Data Warehouse. Die Daten liegen in offenen Dateiformaten auf einem Objektspeicher, und eine Tabellenschicht darüber führt Buch über Schema, Versionen und Transaktionen. So können Berichte und maschinelles Lernen auf denselben Bestand zugreifen, ohne dass Kopien auseinanderlaufen oder nächtliche Ladeläufe die Aktualität begrenzen.

# Code

```python
def transform_0(frame):
    return frame.where(frame['value'] > 0).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_1(frame):
    return frame.where(frame['value'] > 1).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_2(frame):
    return frame.where(frame['value'] > 2).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_3(frame):
    return frame.where(frame['value'] > 3).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_4(frame):
    return frame.where(frame['value'] > 4).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_5(frame):
    return frame.where(frame['value'] > 5).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_6(frame):
    return frame.where(frame['value'] > 6).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_7(frame):
    return frame.where(frame['value'] > 7).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_8(frame):
    return frame.where(frame['value'] > 8).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_9(frame):
    return frame.where(frame['value'] > 9).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_10(frame):
    return frame.where(frame['value'] > 10).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_11(frame):
    return frame.where(frame['value'] > 11).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_12(frame):
    return frame.where(frame['value'] > 12).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%

def transform_13(frame):
    return frame.where(frame['value'] > 13).select('id', 'value', 'updated_at')  # [[kein Link]] %%kein Kommentar%%
```
