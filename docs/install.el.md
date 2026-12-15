# Εγκατάσταση της γέφυρας (βήμα βήμα)

Όλα γίνονται στον λογαριασμό macOS όπου θα τρέχει ο agent, **χωρίς sudo**.
Κάνε ένα βήμα τη φορά. Όπου γράφει `~` σημαίνει ο φάκελος του χρήστη σου.

Οι εντολές τρέχουν από τον φάκελο του repo. Για το build της επέκτασης δες και το `extension/README_INSTALL.md` (στα αγγλικά).

---

## Βήμα 1 – Νέο Telegram bot

1. Στο Telegram άνοιξε τον **@BotFather** (με το μπλε σήμα επαλήθευσης).
2. Γράψε `/newbot`.
3. Δώσε ένα όνομα και μετά ένα username που τελειώνει σε `bot`.
4. Ο BotFather σού δίνει ένα **token** (μοιάζει με `123456:ABC...`). Κράτα το· **μην το δείξεις σε κανέναν και μην το βάλεις σε repo**.
5. Προαιρετικό αλλά καλό: στον BotFather γράψε `/setjoingroups`, διάλεξε το bot, **Disable** (να μη μπαίνει σε ομάδες).

Χρησιμοποίησε **νέο** bot, όχι κάποιο που ήδη χρησιμοποιείς για άλλο σκοπό.

## Βήμα 2 – Το Telegram user ID σου

Είναι ένας αριθμός (όχι το @username).

- Τρόπος Α: στείλε ένα μήνυμα στο **@userinfobot** και σου απαντά με το ID σου.
- Τρόπος Β (χωρίς τρίτο bot): κάνε την εγκατάσταση με ID `1`, στείλε ένα μήνυμα στο νέο σου bot, και δες στο `~/clickwhisper/logs/bridge.log` τη γραμμή `rejected message from <αριθμός>`. Αυτός ο αριθμός είναι το ID σου. Βάλ' τον στο `~/clickwhisper/config.json` στο `owner_id` και ξαναφόρτωσε τη γέφυρα (Βήμα 8).

## Βήμα 3 – Node χωρίς sudo

1. Από το **nodejs.org** κατέβασε το αρχείο **macOS ARM64 (.tar.gz)** της έκδοσης 24 (όνομα σαν `node-v24.x.x-darwin-arm64.tar.gz`). Όχι το `.pkg` (θέλει κωδικό διαχειριστή).
2. Στο Terminal:
   ```sh
   mkdir -p ~/.local/node
   tar -xzf ~/Downloads/node-v24.*-darwin-arm64.tar.gz -C ~/.local/node --strip-components=1
   ~/.local/node/bin/node -v
   ```
   Πρέπει να δεις `v24...`.

## Βήμα 4 – Εγκατάσταση της γέφυρας

1. Κατέβασε τον κώδικα. Στο Terminal:
   ```sh
   git clone https://github.com/Veviloos/clickwhisper-extension ~/src/clickwhisper-extension
   ```
   Αν το macOS ρωτήσει για «command line developer tools», πάτα **Install** και ξανατρέξε την εντολή.
   Μπορείς να διαλέξεις και άλλο φάκελο (π.χ. `~/Downloads/clickwhisper-src`· **όχι** `~/clickwhisper` ούτε `~/Downloads/clickwhisper`: εκεί η γέφυρα κρατά τις ρυθμίσεις της και τα αρχεία των εργασιών) και πήγαινε στον φάκελο `bridge`. **Όχι** μέσα σε άλλον φάκελο που χρησιμοποιεί άλλο πρόγραμμά σου.
2. Πρώτα δοκιμή χωρίς αλλαγές:
   ```sh
   cd ~/src/clickwhisper-extension/bridge
   NODE_BIN="$HOME/.local/node/bin/node" ./install.sh --dry-run
   ```
3. Αν όλα φαίνονται λογικά, η κανονική εγκατάσταση:
   ```sh
   NODE_BIN="$HOME/.local/node/bin/node" ./install.sh
   ```
   Το script μιλά αγγλικά. Θα σε ρωτήσει το **user ID** (Βήμα 2, `Your Telegram user ID`) και το **token** (Βήμα 1, `Token of your NEW bot`). Το token δεν φαίνεται όσο το γράφεις· αυτό είναι σωστό. Αν πατηθεί κατά λάθος σκέτο Enter, ξαναρωτά (έως 3 φορές).
4. Στο τέλος σου δείχνει δύο πράγματα: το **Extension ID** και το **key**. Αποθηκεύονται και στα
   `~/clickwhisper/extension-id.txt` και `~/clickwhisper/extension-manifest-key.txt`.

Τι φτιάχνει: τον φάκελο `~/clickwhisper` (ρυθμίσεις 0600, logs), το αρχείο για το Chrome
στο `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/` και το LaunchAgent στο
`~/Library/LaunchAgents/` ώστε η γέφυρα να ξεκινά μόνη της.

Μπορείς να το ξανατρέξεις όσες φορές θέλεις· δεν χαλάει ό,τι υπάρχει (κρατά κλειδί, ρυθμίσεις, token).

## Βήμα 5 – Προφίλ Chrome για τον agent (προτείνεται ξεχωριστό)

1. Άνοιξε το Chrome (από το `~/Applications`).
2. Πάνω δεξιά, εικονίδιο προφίλ → **Προσθήκη** → **Συνέχεια χωρίς λογαριασμό**. Όνομα π.χ. «Agent».
3. Σε αυτό το προφίλ μπαίνεις μόνο σε όσους λογαριασμούς αποφασίσεις εσύ.

Μπορείς να χρησιμοποιήσεις και το κανονικό σου προφίλ (παράλειψε τα 1–3), αλλά τότε ο agent μπορεί να κάνει κινήσεις σε κάθε λογαριασμό όπου είσαι συνδεδεμένος· σε προστατεύουν μόνο οι ερωτήσεις Yes/No και η λίστα sites.

## Βήμα 6 – Φάκελος λήψεων

Δεν αλλάζεις τίποτα: άφησε τον φάκελο λήψεων του Chrome στις **Λήψεις** (η προεπιλογή) και κλειστή την ερώτηση για τη θέση αποθήκευσης κάθε αρχείου.

Σε μια εργασία του bot, κάθε λήψη περιμένει το Yes σου και αποθηκεύεται στο `~/Downloads/clickwhisper`. Στο τέλος το bot σού λέει πού είναι και στέλνει αντίγραφο στο Telegram μόνο αν πεις ξανά Yes. Οι δικές σου λήψεις δεν αλλάζουν.

Αν έχεις κι άλλη επέκταση που δίνει όνομα στις λήψεις (π.χ. Claude in Chrome), το Chrome σώζει το αρχείο στις Λήψεις πριν απαντήσεις. Με Yes η γέφυρα το μεταφέρει στο `~/Downloads/clickwhisper`· με No σου λέει ότι είναι ήδη εκεί.

## Βήμα 7 – Load unpacked της επέκτασης

1. Φτιάξε την επέκταση με το κλειδί της γέφυρας (Node 24):
   ```sh
   export PATH="$HOME/.local/node/bin:$PATH"
   cd ~/src/clickwhisper-extension/extension
   corepack pnpm install
   CLICKWHISPER_EXTENSION_KEY="$(cat ~/clickwhisper/extension-manifest-key.txt)" corepack pnpm build
   ```
2. Στο προφίλ «Agent» άνοιξε `chrome://extensions`, άναψε **Λειτουργία προγραμματιστή**, πάτα **Φόρτωση μη πακεταρισμένης** και διάλεξε τον φάκελο `dist` της επέκτασης.
3. Έλεγξε ότι το ID της επέκτασης είναι **ίδιο** με το `~/clickwhisper/extension-id.txt`. Αν δεν είναι, το Chrome δεν θα αφήσει την επέκταση να μιλήσει με τη γέφυρα.
4. Στις **Λεπτομέρειες** της επέκτασης, το «Να επιτρέπεται η πρόσβαση σε διευθύνσεις URL αρχείων» μένει **κλειστό**.

Τα κλειδιά API (Anthropic, OpenAI, Gemini κ.λπ.) δεν μπαίνουν στη γέφυρα· ρυθμίζονται στην επέκταση. Οι εργασίες από το Telegram χρησιμοποιούν το μοντέλο που έχεις διαλέξει εκεί ως προεπιλογή, εκτός αν διαλέξεις άλλο με `/model`.

## Βήμα 8 – Έλεγχος

```sh
launchctl print gui/$(id -u)/com.clickwhisper.bridge | grep -E 'state|last exit'
tail -n 20 ~/clickwhisper/logs/bridge.log
```
Πρέπει να δεις `state = running` και στο log `bridge started`. Μετά στείλε `/help` στο bot (απαντά στα αγγλικά).

Αν άλλαξες το `config.json` με το χέρι, ξαναφόρτωσε:
```sh
launchctl kickstart -k gui/$(id -u)/com.clickwhisper.bridge
```

Αν η γέφυρα δεν ξεκινά, κοίτα πρώτα το log: αν γράφει `permissions 644`, τρέξε
`chmod 600 ~/clickwhisper/config.json ~/clickwhisper/secrets.env`.

## Απεγκατάσταση

```sh
./uninstall.sh --dry-run   # δείχνει τι θα κάνει
./uninstall.sh
```
Όλα πάνε στον **Κάδο**, τίποτα δεν σβήνεται οριστικά. Ρωτά χωριστά αν θα πάει στον Κάδο και ο φάκελος `~/clickwhisper` (εκεί είναι το token).
