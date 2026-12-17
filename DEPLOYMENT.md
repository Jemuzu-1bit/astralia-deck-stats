# Deploy completo su Vercel

Per account e mazzi persistenti, segui anche [DATABASE.md](DATABASE.md) e
configura le due variabili `VITE_SUPABASE_*` nella build Vercel.

Il frontend React/Vite e il server Socket.IO vengono pubblicati nello stesso
progetto Vercel. Il backend richiede un Redis esterno condiviso: salva le stanze
e distribuisce gli aggiornamenti tra le istanze. Componenti visivi e regole delle
carte restano gli stessi.

## Impostazioni del progetto

| Impostazione | Valore |
| --- | --- |
| Root Directory | Radice del repository (`.`), **non `client`** |
| Framework | Vite |
| Node.js | 24.x |
| Install Command | `npm ci && npm --prefix client ci` |
| Build Command | `npm run build:vercel` |
| Output Directory | `client/dist` |
| Production Branch | `main` |
| Fluid Compute | Abilitato |

I comandi e le route sono definiti in `vercel.json`. La Function `api/game.js`
esporta il server HTTP con Socket.IO e usa una durata massima di 300 secondi.
Dopo 255 secondi il client apre un nuovo WebSocket. Quando il collegamento è
pronto, Redis trasferisce il posto del giocatore o dello spettatore in un'unica
operazione. Il client applica lo stato aggiornato, riprende le azioni in attesa
con lo stesso identificativo e chiude il collegamento precedente. In caso di
caduta imprevista recupera la sessione tramite la riconnessione automatica.

La build Vercel configura `/api/game/socket.io` come endpoint del client. La build
locale normale continua a usare `/socket.io`. Rimuovere l'eventuale vecchia
variabile `VITE_SERVER_URL` dalla configurazione Vercel: il server ora e' sullo
stesso dominio. Il comando di build segnala un errore se e' ancora impostata.

## Redis

Creare o collegare un servizio Redis che supporti connessioni TCP/TLS, `EVAL`,
`PUBLISH`/`SUBSCRIBE`, `GET`, `SET`, `DEL` e `SCAN`. Un endpoint solo REST non e'
sufficiente. Configurare persistenza e una policy senza eviction delle stanze
attive; il TTL applicativo rimuove le stanze scadute. Preferire la stessa area
geografica per Redis e la regione della Function, da impostare nel progetto.

Impostare nelle Environment Variables di Vercel, esclusivamente lato server:

| Variabile | Esempio |
| --- | --- |
| `REDIS_URL` | `rediss://default:PASSWORD@HOST:6379` |
| `REDIS_KEY_PREFIX` | `astralia:production` |

Non usare il prefisso `VITE_` per queste variabili: le credenziali Redis non
devono arrivare al browser. Il modello e' in `.env.example`; non commettere `.env`.
Vercel rifiuta l'avvio senza Redis, evitando un fallback involontario a stanze
locali a ciascuna Function.

Usare un database o un prefisso distinto per Production e Preview. Anche preview
di branch diversi devono avere namespace distinti se non devono condividere
stanze. Versioni compatibili dello stesso ambiente devono mantenere lo stesso
prefisso per poter riprendere le sessioni dopo un deploy. Il formato attuale
delle stanze va migrato esplicitamente se cambia in future versioni.

## Tornei

Prima di pubblicare il frontend, applica su Supabase la migrazione
[`202612170001_tournaments.sql`](supabase/migrations/202612170001_tournaments.sql).
Gli organizzatori usano Discord. Gli ospiti si iscrivono con un nome e i mazzi
locali e ritrovano il proprio posto dallo stesso browser. Le partite usano il
server di gioco delle room. Imposta `SUPABASE_TOURNAMENTS_KEY` sul server con
una chiave segreta del progetto Supabase. Per lo sviluppo locale, il server legge
le variabili da `client/.env.local`. Mantieni le chiavi del server senza
prefisso `VITE_` e autorizza i percorsi `/tournaments` e `/tournaments/**` nelle
Redirect URLs di Supabase per il ritorno dal login Discord.

Per attivare creazione e importazione su Challonge, registra un'app OAuth nel
[Developer Portal Challonge](https://connect.challonge.com) e imposta sul server
`CHALLONGE_CLIENT_ID`, `CHALLONGE_CLIENT_SECRET`, `CHALLONGE_REDIRECT_URI` e
`TOURNAMENT_CREDENTIAL_SECRET`. Quest'ultima è una chiave casuale di almeno
32 caratteri, usata per cifrare i token salvati. L'URI di ritorno deve essere
identico a quello registrato su Challonge, per esempio
`https://<dominio-del-sito>/tournaments`.

Challonge gestisce il tabellone dei tornei collegati. Il sito sincronizza lo stato
mentre un partecipante consulta il torneo, quando invia un risultato o quando
l'organizzatore seleziona **Sync Challonge**. I risultati in attesa di invio
restano salvati in Supabase e i conflitti sono visibili nella pagina del match.
Se si raggiunge il limite dell'API, il sito attende prima di riprovare.

## Comportamento del backend

- Ogni comando lavora su una copia della stanza. Uno script Lua salva lo stato
  e pubblica gli eventi in un'unica operazione, solo se la versione letta non e'
  stata modificata nel frattempo. In caso di conflitto, il comando viene ricalcolato.
- Le proiezioni inviate a host, ospite e spettatori usano gli stessi filtri di
  `roomState.js`; lo stato completo e i token non vengono trasmessi agli altri utenti.
- Le azioni del client vengono inviate in ordine, con conferma e identificativo.
  Il backend riconosce gli ultimi 512 comandi della stanza per evitare duplicati
  durante le riconnessioni. La coda vive nella scheda: un ricaricamento completo
  non conserva azioni che non sono ancora state salvate sul server.
- Redis Pub/Sub distribuisce gli aggiornamenti. Le istanze con utenti connessi
  rileggono periodicamente lo stato per recuperare eventuali notifiche perse.
- Il client verifica la risposta applicativa ogni 15 secondi e ricrea il
  collegamento se il controllo resta senza conferma per 5 secondi. Il recupero
  della sessione viene ritentato ogni 3 secondi fino alla conferma; i comandi
  senza conferma conservano il proprio identificativo durante il recupero.
- I heartbeat rinnovano la presenza. Dopo una terminazione improvvisa, una
  presenza non rinnovata scade entro 90 secondi. Le stanze senza giocatori
  scadono dopo 30 minuti; gli spettatori da soli non le mantengono vive.
  Se il WebSocket e' ancora aperto, un giocatore autenticato recupera
  automaticamente il proprio posto scaduto, purche' non sia occupato da
  un'altra scheda. La pagina segnala quando il recupero e' in corso.
- Le frecce temporanee usano scadenze assolute. Un controllo periodico pulisce
  lo stato; la scadenza viene verificata anche alla successiva azione o riconnessione.
- Un riavvio della Function non elimina le partite. Redis deve invece restare
  disponibile e preservare i dati; durante un'interruzione le azioni attendono
  il recupero del collegamento.

## Avvio e verifiche locali

Il flusso esistente `npm --prefix server start` e `npm --prefix client run dev`
funziona senza Redis, usando memoria locale per sviluppo. Per usare Redis anche
localmente, impostare le due variabili nell'ambiente oppure, dalla radice:

```sh
node --env-file=.env server/server.js
```

Dopo aver installato le dipendenze con `npm ci`, `npm --prefix server ci` e
`npm --prefix client ci`, eseguire:

```sh
npm --prefix server test
node --test client/tests/gameConnection.test.mjs
node --test client/tests/deckLinks.test.mjs
npm run build:vercel
```

Il test Redis di `server/distributed.test.mjs` viene eseguito solo con
`TEST_REDIS_URL` impostata. Usa due connessioni indipendenti e un namespace
casuale dedicato, che ripulisce senza usare `FLUSHDB`. Esempio PowerShell per
un Redis locale gia' disponibile:

```powershell
$env:TEST_REDIS_URL = 'redis://127.0.0.1:6379'
node --test server/distributed.test.mjs
```

Prima del cambio dominio verificare nel deploy di preview: `/api/health`, apertura
diretta e refresh di `/my-decks`, lobby, partita a due browser, spettatore e
privacy delle mani. Tenere aperta la partita per almeno 15 minuti e giocare
durante i passaggi automatici per verificare la continuità del tavolo.

Le stanze gia' presenti nella memoria del vecchio server Render non vengono
trasferite automaticamente: effettuare il passaggio quando non ci sono partite
attive. Conservare lo stesso dominio HTTPS per mantenere mazzi e preferenze
salvati nel `localStorage` dei browser.

Riferimenti: [WebSocket su Vercel](https://vercel.com/docs/functions/websockets),
[durata delle Functions](https://vercel.com/docs/functions/configuring-functions/duration).
