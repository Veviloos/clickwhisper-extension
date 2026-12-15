export type Lang = 'en' | 'el';
let lang: Lang = 'en';
export const setLang = (l: Lang) => { lang = l; document.documentElement.lang = l; };
export const getLang = () => lang;

/** Greek for each English text; anything missing stays English. {name} marks a value filled in. */
const EL: Record<string, string> = {
  'Write': 'Γράψε', 'Learn': 'Μάθε', 'Plan': 'Σχέδιο', 'Brainstorm': 'Ιδέες',
  'Help me write a friendly note to a new neighbour': 'Βοήθησέ με να γράψω ένα φιλικό σημείωμα σε έναν νέο γείτονα',
  'Explain how vaccines train the immune system, simply': 'Εξήγησε απλά πώς τα εμβόλια εκπαιδεύουν το ανοσοποιητικό',
  'Plan a week of easy, healthy dinners': 'Οργάνωσε μια εβδομάδα με εύκολα, υγιεινά βραδινά',
  'Give me ten names for a small coffee shop': 'Δώσε μου δέκα ονόματα για ένα μικρό καφέ',
  'You': 'Εσύ', 'Good morning': 'Καλημέρα', 'Good afternoon': 'Καλό απόγευμα', 'Good evening': 'Καλησπέρα',
  'How can I help you today?': 'Πώς μπορώ να σε βοηθήσω σήμερα;',
  'Reply…': 'Απάντηση…',
  'Start a chat in {name}…': 'Ξεκίνα μια συνομιλία στο {name}…',
  'Sample replies are on. Add a provider in': 'Είναι ενεργές οι δοκιμαστικές απαντήσεις. Πρόσθεσε πάροχο στις',
  'for real answers.': 'για πραγματικές απαντήσεις.',
  'Settings': 'Ρυθμίσεις', 'Chats': 'Συνομιλίες', 'Projects': 'Projects', 'New chat': 'Νέα συνομιλία',
  'Search chats': 'Αναζήτηση', 'No matching chats': 'Καμία συνομιλία δεν ταιριάζει', 'Your chats will show up here': 'Οι συνομιλίες σου θα εμφανίζονται εδώ',
  'Toggle sidebar (⌘\\)': 'Εμφάνιση/απόκρυψη πλαϊνής στήλης (⌘\\)', 'Rename': 'Μετονομασία', 'Delete': 'Διαγραφή',
  'Delete “{name}”? This can’t be undone.': 'Διαγραφή της «{name}»; Δεν αναιρείται.',
  'Delete the project “{name}”? Its chats are kept and move out of the project.': 'Διαγραφή του project «{name}»; Οι συνομιλίες του μένουν και βγαίνουν από το project.',
  'Untitled project': 'Project χωρίς όνομα',
  'Without a provider': 'Χωρίς πάροχο', 'Choose a model': 'Διάλεξε μοντέλο', 'Search models': 'Αναζήτηση μοντέλων',
  'No matching models': 'Κανένα μοντέλο δεν ταιριάζει', 'Loading models…': 'Φόρτωση μοντέλων…', 'Manage providers…': 'Διαχείριση παρόχων…',
  'Drop images or text files to attach': 'Άφησε εδώ εικόνες ή αρχεία κειμένου', 'Attach images or text files': 'Επισύναψη εικόνων ή αρχείων κειμένου',
  'Message': 'Μήνυμα', 'Stop (Esc)': 'Διακοπή (Esc)', 'Stop': 'Διακοπή', 'Send': 'Αποστολή',
  'Clickwhisper can make mistakes. Double-check important answers.': 'Το Clickwhisper μπορεί να κάνει λάθη. Έλεγξε τις σημαντικές απαντήσεις.',
  'Stopped': 'Σταμάτησε', 'Copy': 'Αντιγραφή',
  'Your chats': 'Οι συνομιλίες σου', 'Search your chats…': 'Αναζήτηση στις συνομιλίες σου…',
  '1 chat': '1 συνομιλία', '{n} chats': '{n} συνομιλίες', ' matching “{name}”': ' για «{name}»',
  'Last message {name}': 'Τελευταίο μήνυμα {name}',
  'Use Chrome': 'Χρήση Chrome', 'Searching the web…': 'Αναζήτηση στο ίντερνετ…', 'Searched the web': 'Αναζήτηση στο ίντερνετ', '1 step': '1 βήμα', '{n} steps': '{n} βήματα', 'didn’t finish': 'δεν ολοκληρώθηκε',
  'Allow Clickwhisper on {name}?': 'Να επιτρέπεται το Clickwhisper στο {name};', 'Allow this step?': 'Να επιτρέπεται αυτό το βήμα;',
  'Allow': 'Να επιτρέπεται', 'Always for this site': 'Πάντα για αυτό το site', 'Deny': 'Άρνηση', 'Permission': 'Άδεια',
  'Allowed': 'Επιτράπηκε', 'Not allowed': 'Δεν επιτράπηκε', 'No answer, so not allowed': 'Χωρίς απάντηση, άρα όχι', 'this step': 'αυτό το βήμα',
  'Always allowed': 'Πάντα επιτρέπεται', 'Click to open': 'Πάτα για άνοιγμα',
  'Page': 'Σελίδα', 'Document': 'Έγγραφο', 'Picture': 'Εικόνα', 'Code': 'Κώδικας', 'Diagram': 'Διάγραμμα',
  'Preview': 'Προεπισκόπηση', 'Download': 'Λήψη', 'Artifact': 'Artifact',
  'Work in a folder (Code)': 'Δουλειά σε φάκελο (Κώδικας)', 'Stop working in this folder': 'Τέλος δουλειάς σε αυτόν τον φάκελο',
  'Memory': 'Μνήμη', 'Connectors': 'Connectors', 'Saved to memory': 'Αποθηκεύτηκε στη μνήμη', 'Forgot': 'Ξεχάστηκε', 'Forget': 'Ξέχασέ το',
  'Clickwhisper can remember things you tell it, like your name, preferences and projects, and use them in new chats. It is kept only on this Mac.':
    'Το Clickwhisper μπορεί να θυμάται όσα του λες, όπως το όνομά σου, τις προτιμήσεις σου και τα projects σου, και να τα χρησιμοποιεί σε νέες συνομιλίες. Κρατιούνται μόνο σε αυτό το Mac.',
  'Remember things across chats': 'Να θυμάται από συνομιλία σε συνομιλία', 'What Clickwhisper remembers': 'Τι θυμάται το Clickwhisper',
  'Nothing yet. Say “remember that…” in a chat.': 'Τίποτα ακόμα. Γράψε «θυμήσου ότι…» σε μια συνομιλία.',
  'Forget everything': 'Ξέχασέ τα όλα', 'Forget everything? This can’t be undone.': 'Να ξεχαστούν όλα; Δεν αναιρείται.',
  'List files': 'Λίστα αρχείων', 'Read {name}': 'Ανάγνωση {name}', 'Write {name}': 'Εγγραφή {name}', 'Edit {name}': 'Αλλαγή {name}',
  'Search files': 'Αναζήτηση σε αρχεία', 'Run command': 'Εκτέλεση εντολής',
  'Allow Clickwhisper to edit files in {name}?': 'Να επιτρέπεται στο Clickwhisper να αλλάζει αρχεία στο {name};',
  'Always in this chat': 'Πάντα σε αυτή τη συνομιλία', 'Run this command?': 'Να τρέξει αυτή η εντολή;',
  'Always allow «{name}» commands in this chat': 'Πάντα οι εντολές «{name}» σε αυτή τη συνομιλία',
  'Off': 'Κλειστό', 'Connecting…': 'Σύνδεση…', 'Can’t connect': 'Δεν συνδέεται', 'Connected · 1 tool': 'Συνδέθηκε · 1 εργαλείο',
  'Connected · {n} tools': 'Συνδέθηκε · {n} εργαλεία', '{name} saved': '{name} αποθηκεύτηκε', 'Turn off': 'Απενεργοποίηση', 'Turn on': 'Ενεργοποίηση',
  'Reconnect': 'Επανασύνδεση', 'Remove the connector “{name}”?': 'Αφαίρεση του connector «{name}»;',
  'Connectors are MCP servers that give Clickwhisper more tools. You’re asked before a connector tool runs. Header and environment values are encrypted in your Mac’s keychain.':
    'Οι connectors είναι MCP servers που δίνουν στο Clickwhisper περισσότερα εργαλεία. Σε ρωτάει πριν τρέξει εργαλείο connector. Οι τιμές headers και environment κρυπτογραφούνται στο keychain του Mac.',
  'Add a connector': 'Προσθήκη connector', 'Name': 'Όνομα', 'Type': 'Τύπος', 'Remote server (URL)': 'Απομακρυσμένος server (URL)',
  'Local command': 'Τοπική εντολή', 'Server address': 'Διεύθυνση server', 'Headers (optional, one per line)': 'Headers (προαιρετικά, ένα ανά γραμμή)',
  'Command': 'Εντολή', 'Arguments': 'Ορίσματα', 'Environment (optional, one per line)': 'Environment (προαιρετικά, ένα ανά γραμμή)', 'Add': 'Προσθήκη',
  'Use {name}': 'Χρήση {name}', 'Allow {name} to run?': 'Να τρέξει το {name};', 'Always allow': 'Πάντα να επιτρέπεται',
  'Use the Mac': 'Χρήση του Mac', 'Allow Clickwhisper to use {name}?': 'Να επιτρέπεται στο Clickwhisper να χρησιμοποιεί το {name};',
  'Allow Clickwhisper to see your screen?': 'Να επιτρέπεται στο Clickwhisper να βλέπει την οθόνη σου;', 'Allow for this chat': 'Επιτρέπεται σε αυτή τη συνομιλία',
  'Today': 'Σήμερα', 'Yesterday': 'Χθες', 'Previous 7 days': 'Τελευταίες 7 μέρες', 'Previous 30 days': 'Τελευταίες 30 μέρες', 'Older': 'Παλαιότερα',
  'just now': 'μόλις τώρα',
  'New project': 'Νέο project',
  'A project keeps related chats together. Its instructions and files are given to every chat in it.': 'Ένα project κρατά μαζί σχετικές συνομιλίες. Οι οδηγίες και τα αρχεία του δίνονται σε κάθε συνομιλία του.',
  'No projects yet. Create one to give chats shared instructions and files.': 'Δεν υπάρχουν projects ακόμα. Φτιάξε ένα για κοινές οδηγίες και αρχεία.',
  'No instructions yet': 'Χωρίς οδηγίες ακόμα', '1 file': '1 αρχείο', '{n} files': '{n} αρχεία', 'updated {name}': 'ενημέρωση {name}',
  'Project name': 'Όνομα project', 'Delete project': 'Διαγραφή project', 'Chats in this project': 'Συνομιλίες σε αυτό το project',
  'Start a chat above. It will use this project’s instructions and files.': 'Ξεκίνα μια συνομιλία από πάνω. Θα χρησιμοποιεί τις οδηγίες και τα αρχεία του project.',
  'Instructions': 'Οδηγίες', 'Files': 'Αρχεία',
  'How should replies in this project be written? e.g. “Answer in British English, keep it short.”': 'Πώς να γράφονται οι απαντήσεις σε αυτό το project; π.χ. «Απάντα σύντομα, στα ελληνικά.»',
  'Add text files': 'Προσθήκη αρχείων κειμένου', 'or drop them here': 'ή άφησέ τα εδώ', 'Remove {name}': 'Αφαίρεση {name}',
  'General': 'Γενικά', 'Appearance': 'Εμφάνιση', 'Providers': 'Πάροχοι', 'Data': 'Δεδομένα', 'Close': 'Κλείσιμο',
  'What should Clickwhisper call you?': 'Πώς να σε λέει το Clickwhisper;', 'Language': 'Γλώσσα',
  'Shortcuts: ⌘N new chat · ⌘, settings · ⌘\\ show or hide the sidebar · Shift+Return new line · Esc stop a reply': 'Συντομεύσεις: ⌘N νέα συνομιλία · ⌘, ρυθμίσεις · ⌘\\ πλαϊνή στήλη · Shift+Return νέα γραμμή · Esc διακοπή απάντησης',
  'Light': 'Ανοιχτό', 'Dark': 'Σκούρο', 'Match system': 'Όπως το σύστημα',
  'Add the services you use. Keys are encrypted in your Mac’s keychain and only sent to their own service. Without any provider, Clickwhisper gives sample replies.': 'Πρόσθεσε τις υπηρεσίες που χρησιμοποιείς. Τα κλειδιά κρυπτογραφούνται στο keychain του Mac και στέλνονται μόνο στη δική τους υπηρεσία. Χωρίς πάροχο, το Clickwhisper δίνει δοκιμαστικές απαντήσεις.',
  'Default model for new chats': 'Προεπιλεγμένο μοντέλο για νέες συνομιλίες', 'Choose a model…': 'Διάλεξε μοντέλο…', 'Sample replies': 'Δοκιμαστικές απαντήσεις',
  'Not set up': 'Δεν έχει ρυθμιστεί', 'Can’t load models': 'Δεν φορτώνουν τα μοντέλα', 'Connected · 1 model': 'Συνδέθηκε · 1 μοντέλο', 'Connected · {n} models': 'Συνδέθηκε · {n} μοντέλα',
  '{name} address': 'Διεύθυνση {name}', '{name} API key': 'Κλειδί API {name}', 'Key saved · paste to replace': 'Το κλειδί αποθηκεύτηκε · επικόλλησε για αλλαγή',
  'API key': 'Κλειδί API', 'API key (optional)': 'Κλειδί API (προαιρετικό)', 'Save': 'Αποθήκευση', 'Remove': 'Αφαίρεση',
  'Your chats and projects are stored on this Mac (and on your sync server, encrypted, if Sync is on). You have {name}.': 'Οι συνομιλίες και τα projects σου αποθηκεύονται σε αυτό το Mac (και κρυπτογραφημένα στον server συγχρονισμού σου, αν είναι ανοιχτός ο Συγχρονισμός). Έχεις {name}.',
  'Your chats and projects are stored on this phone (and on your sync server, encrypted, if Sync is on). You have {name}.': 'Οι συνομιλίες και τα projects σου αποθηκεύονται σε αυτό το κινητό (και κρυπτογραφημένα στον server συγχρονισμού σου, αν είναι ανοιχτός ο Συγχρονισμός). Έχεις {name}.',
  'Scan code': 'Σάρωση κωδικού', 'Or paste the code': 'Ή επικόλλησε τον κωδικό',
  'On your Mac, open Clickwhisper → Settings → Sync → Show code, then scan it here.': 'Στον Mac άνοιξε Clickwhisper → Ρυθμίσεις → Συγχρονισμός → Εμφάνιση κωδικού και σκάναρέ τον εδώ.',
  'This is not a Clickwhisper sync code.': 'Αυτός δεν είναι κωδικός συγχρονισμού του Clickwhisper.',
  'Stop syncing on this phone? Nothing is deleted.': 'Να σταματήσει ο συγχρονισμός σε αυτό το κινητό; Δεν σβήνεται τίποτα.',
  'Keeps your chats, projects, memory, settings and API keys the same on this phone and in Clickwhisper on your Mac, through your own sync server. Everything is encrypted on your devices; the server cannot read it.': 'Κρατά ίδιες τις συνομιλίες, τα projects, τη μνήμη, τις ρυθμίσεις και τα κλειδιά API σε αυτό το κινητό και στο Clickwhisper του Mac, μέσω του δικού σου server συγχρονισμού. Όλα κρυπτογραφούνται στις συσκευές σου· ο server δεν μπορεί να τα διαβάσει.',
  'Add device': 'Προσθήκη συσκευής',
  'Add files, photos and more': 'Πρόσθεσε αρχεία, φωτογραφίες και άλλα',
  'Anthropic models search the web for facts that change': 'Τα μοντέλα της Anthropic ψάχνουν στο internet ό,τι αλλάζει',
  'Artifacts': 'Artifacts',
  'Artifacts in this chat': 'Artifacts της συνομιλίας',
  'Ask Clickwhisper': 'Ρώτα το Clickwhisper',
  'Ask Clickwhisper to build a feature, fix a bug or explain your code.': 'Ζήτα από το Clickwhisper να φτιάξει κάτι νέο, να διορθώσει ένα λάθος ή να σου εξηγήσει τον κώδικά σου.',
  'Back': 'Πίσω',
  'Camera': 'Κάμερα',
  'Coding sessions run on your Mac. Starting and continuing them from the phone is coming next.': 'Οι συνεδρίες κώδικα τρέχουν στον Mac. Η έναρξη και η συνέχισή τους από το κινητό έρχεται στο επόμενο βήμα.',
  'Connected · synced': 'Συνδεδεμένο · συγχρονισμένο',
  'Devices': 'Συσκευές',
  'Incognito chat': 'Ανώνυμη συνομιλία',
  'Last seen {name}': 'Τελευταία φορά {name}',
  'Manage devices': 'Διαχείριση συσκευών',
  'Menu': 'Μενού',
  'More': 'Περισσότερα',
  'New artifact': 'Νέο artifact',
  'No artifacts in this chat yet.': 'Δεν υπάρχουν ακόμα artifacts σε αυτή τη συνομιλία.',
  'No artifacts yet': 'Δεν υπάρχουν ακόμα artifacts',
  'Off in incognito chats': 'Κλειστή στις ανώνυμες συνομιλίες',
  'Pair with Clickwhisper on your Mac': 'Σύνδεση με το Clickwhisper του Mac',
  'Photos': 'Φωτογραφίες',
  'Pin projects you use often. They show up here.': 'Καρφίτσωσε τα projects που χρησιμοποιείς συχνά. Θα εμφανίζονται εδώ.',
  'Start a coding session': 'Ξεκίνα μια συνεδρία κώδικα',
  'Start your first session': 'Ξεκίνα την πρώτη σου συνεδρία',
  'Synced': 'Συγχρονισμένο',
  'This chat isn’t saved, synced or added to memory.': 'Αυτή η συνομιλία δεν αποθηκεύεται, δεν συγχρονίζεται και δεν μπαίνει στη μνήμη.',
  'This phone': 'Αυτό το κινητό',
  'This Mac': 'Αυτό το Mac',
  'Web search': 'Αναζήτηση στο internet',
  'Show more': 'Εμφάνιση περισσότερων',
  'Show less': 'Εμφάνιση λιγότερων',
  'Model': 'Μοντέλο', 'Start a chat below. It will use this project’s instructions and files.': 'Ξεκίνα μια συνομιλία από κάτω. Θα χρησιμοποιεί τις οδηγίες και τα αρχεία του project.',
  'Waiting for {name}… Clickwhisper has to be open on it.': 'Περιμένει το {name}… Το Clickwhisper πρέπει να είναι ανοιχτό εκεί.', 'Mac': 'Mac',
  'on {name}': 'στο {name}', 'Always': 'Πάντα',
  'Research': 'Έρευνα', 'Turn off Research': 'Κλείσιμο Έρευνας', 'Needs a Claude model': 'Θέλει μοντέλο Claude',
  'Sync': 'Συγχρονισμός', 'Sync code': 'Κωδικός συγχρονισμού', 'Sync server address': 'Διεύθυνση server συγχρονισμού',
  'Keeps your chats, projects, memory, settings and API keys the same on this Mac and in Clickwhisper for Android, through your own sync server. Everything is encrypted on your devices; the server cannot read it.': 'Κρατά ίδιες τις συνομιλίες, τα projects, τη μνήμη, τις ρυθμίσεις και τα κλειδιά API σε αυτό το Mac και στο Clickwhisper για Android, μέσω του δικού σου server συγχρονισμού. Όλα κρυπτογραφούνται στις συσκευές σου· ο server δεν μπορεί να τα διαβάσει.',
  'Connect': 'Σύνδεση', 'Synced with {name}': 'Συγχρονίζεται με {name}', 'Not syncing right now': 'Δεν συγχρονίζεται αυτή τη στιγμή',
  'Add your phone': 'Πρόσθεσε το κινητό σου',
  'In Clickwhisper for Android, tap “Scan code” and point the camera here. Anyone with this code can read your synced data: don’t share it.': 'Στο Clickwhisper για Android πάτα «Σάρωση κωδικού» και στόχευσε εδώ με την κάμερα. Όποιος έχει αυτόν τον κωδικό μπορεί να διαβάσει τα συγχρονισμένα δεδομένα σου: μην τον δείχνεις σε άλλους.',
  'The sync address must start with https://': 'Η διεύθυνση συγχρονισμού πρέπει να αρχίζει με https://',
  'Unknown token.': 'Ο server ανήκει ήδη σε άλλη συσκευή ή ο κωδικός είναι λάθος.',
  'Too many wrong tokens. Try again later.': 'Πολλές λάθος προσπάθειες. Δοκίμασε ξανά σε λίγο.',
  'Cloudflare is blocking sync (a browser check such as Bot Fight Mode). Turn it off for the sync address.': 'Το Cloudflare μπλοκάρει τον συγχρονισμό (έλεγχος browser, π.χ. Bot Fight Mode). Κλείσ’ το για τη διεύθυνση συγχρονισμού.',
  'fetch failed': 'Ο server συγχρονισμού δεν απαντά.',
  'Show code': 'Εμφάνιση κωδικού', 'Stop syncing': 'Διακοπή συγχρονισμού',
  'Stop syncing on this Mac? Nothing is deleted; you can connect again.': 'Να σταματήσει ο συγχρονισμός σε αυτό το Mac; Δεν σβήνεται τίποτα· μπορείς να συνδεθείς ξανά.',
  '1 project': '1 project', '{n} projects': '{n} projects', ' and ': ' και ',
  'Delete all chats': 'Διαγραφή όλων των συνομιλιών', 'Delete all chats? Projects stay. This can’t be undone.': 'Διαγραφή όλων των συνομιλιών; Τα projects μένουν. Δεν αναιρείται.',
  '{name}: only text files can be added here.': '{name}: εδώ μπαίνουν μόνο αρχεία κειμένου.', '{name} is larger than 5 MB.': 'Το {name} είναι πάνω από 5 MB.',
  '{name} is larger than 1 MB.': 'Το {name} είναι πάνω από 1 MB.', '{name} isn’t an image or a text file.': 'Το {name} δεν είναι εικόνα ή αρχείο κειμένου.',
  'Cancel': 'Ακύρωση', 'Skills': 'Skills', 'Plugins': 'Plugins', 'Added: {name}': 'Προστέθηκε: {name}',
  'Skills are folders of instructions for a kind of task. Clickwhisper reads a skill only when a task needs it.': 'Τα skills είναι φάκελοι με οδηγίες για ένα είδος δουλειάς. Το Clickwhisper διαβάζει ένα skill μόνο όταν το χρειάζεται μια εργασία.',
  'No skills yet.': 'Δεν υπάρχουν skills ακόμα.', 'from {name}': 'από {name}', 'Remove the skill “{name}”?': 'Αφαίρεση του skill «{name}»;',
  'Add a skill (.skill, .zip or folder)': 'Πρόσθεσε skill (.skill, .zip ή φάκελο)',
  'A plugin bundles skills, “/” commands and connectors. A plugin’s connectors are added switched off: turn each one on under Connectors after checking its command.': 'Ένα plugin έχει μαζί skills, εντολές «/» και connectors. Τα connectors ενός plugin μπαίνουν σβηστά: άναψε το καθένα στα Connectors, αφού δεις την εντολή του.', 'All': 'Όλα',
  'No plugins yet.': 'Δεν υπάρχουν plugins ακόμα.', 'Remove the plugin “{name}”?': 'Αφαίρεση του plugin «{name}»;',
  'From GitHub': 'Από GitHub', 'From a file or folder': 'Από αρχείο ή φάκελο', 'Install': 'Εγκατάσταση', 'Installing…': 'Εγκατάσταση…',
  '1 skill': '1 skill', '{n} skills': '{n} skills', '1 command': '1 εντολή', '{n} commands': '{n} εντολές', '1 connector': '1 connector', '{n} connectors': '{n} connectors',
  'Read a skill': 'Ανάγνωση skill', 'Commands': 'Εντολές', 'Skill': 'Skill', 'from plugin {name}': 'από το plugin {name}',
  'Search': 'Αναζήτηση', 'Your library': 'Η βιβλιοθήκη σου', 'Pinned': 'Καρφιτσωμένα', 'Recents': 'Πρόσφατα', 'Pin': 'Καρφίτσωμα', 'Unpin': 'Ξεκαρφίτσωμα',
  'More options': 'Περισσότερες επιλογές', 'Recent artifacts': 'Πρόσφατα artifacts', 'View all': 'Προβολή όλων', 'Search artifacts…': 'Αναζήτηση artifacts…',
  'No matching artifacts': 'Κανένα artifact δεν ταιριάζει', 'Artifacts you make in chats show up here.': 'Τα artifacts που φτιάχνεις στις συνομιλίες εμφανίζονται εδώ.',
  'Upload': 'Ανέβασμα', 'Project': 'Project', 'No project': 'Χωρίς project', 'No projects yet': 'Κανένα project ακόμα',
  'Effort': 'Effort', 'More models': 'Περισσότερα μοντέλα', 'Low': 'Χαμηλό', 'Medium': 'Μέτριο', 'High': 'Υψηλό',
  'For your toughest challenges': 'Για τις πιο δύσκολες προκλήσεις', 'For complex work and everyday tasks': 'Για σύνθετη δουλειά και καθημερινές εργασίες',
  'Most efficient for simpler tasks': 'Το πιο οικονομικό για απλές εργασίες', 'Fastest for quick answers': 'Το πιο γρήγορο για σύντομες απαντήσεις',
  'Asks before using new tools or opening new websites': 'Ρωτά πριν χρησιμοποιήσει νέα εργαλεία ή ανοίξει νέα sites',
  'Works on its own and stops to ask when something looks unsafe': 'Δουλεύει μόνο του και σταματά να ρωτήσει όταν κάτι φαίνεται επικίνδυνο',
  'Read aloud': 'Ανάγνωση φωναχτά', 'Stop reading': 'Διακοπή ανάγνωσης', 'Retry': 'Ξανά', '{n} min': '{n} λεπ.', '{n} s': '{n} δευτ.',
  'ran 1 command': 'έτρεξε 1 εντολή', 'ran {n} commands': 'έτρεξε {n} εντολές', 'read 1 file': 'διάβασε 1 αρχείο', 'read {n} files': 'διάβασε {n} αρχεία',
  'changed 1 file': 'άλλαξε 1 αρχείο', 'changed {n} files': 'άλλαξε {n} αρχεία', 'looked through files': 'κοίταξε αρχεία', 'used Chrome': 'χρησιμοποίησε το Chrome',
  'used the Mac': 'χρησιμοποίησε τον Mac', 'ran 1 helper': 'έστειλε 1 βοηθό', 'ran {n} helpers': 'έστειλε {n} βοηθούς', 'read a skill': 'διάβασε ένα skill', 'used {name}': 'χρησιμοποίησε το {name}',
  'Chat': 'Συνομιλία', 'New session': 'Νέα συνεδρία', 'Sessions': 'Συνεδρίες', 'Your sessions will show up here': 'Οι συνεδρίες σου θα εμφανίζονται εδώ',
  'Welcome, {name}': 'Καλώς ήρθες, {name}', 'Describe a task or ask a question': 'Περίγραψε μια εργασία ή κάνε μια ερώτηση',
  'Add files, folders and more': 'Αρχεία, φάκελοι και άλλα', 'Add files or photos': 'Προσθήκη αρχείων ή φωτογραφιών', 'Add folder': 'Προσθήκη φακέλου',
  'Slash commands': 'Εντολές «/»', 'Permission mode': 'Λειτουργία αδειών', 'Auto': 'Auto', 'Manual': 'Χειροκίνητα',
  'Bypass permissions': 'Παράκαμψη αδειών', 'Default': 'Προεπιλογή',
  'Does lower-risk actions on its own judgement and asks before the rest': 'Κάνει μόνο του ό,τι κρίνει λιγότερο επικίνδυνο και ρωτά για τα υπόλοιπα',
  'Asks before edits and most commands': 'Ρωτά πριν από αλλαγές και τις περισσότερες εντολές',
  'Edits and deletes project files without asking': 'Αλλάζει και σβήνει αρχεία του έργου χωρίς να ρωτά',
  'Explores first and proposes a plan before editing': 'Πρώτα ψάχνει και προτείνει σχέδιο πριν αλλάξει κάτι',
  'Runs without asking, except for dangerous commands': 'Δουλεύει χωρίς να ρωτά, εκτός από επικίνδυνες εντολές',
  'Allow “Bypass permissions” in Settings': 'Να επιτρέπεται η «Παράκαμψη αδειών» στις Ρυθμίσεις',
  'Choose folder': 'Επιλογή φακέλου', 'Recent': 'Πρόσφατοι', 'Open folder…': 'Άνοιγμα φακέλου…', 'Local': 'Τοπικά', 'Runs on this Mac': 'Τρέχει σε αυτόν τον Mac',
  'Add instructions': 'Προσθήκη οδηγιών', 'Instructions for {name}': 'Οδηγίες για {name}',
  'Saved as CLAUDE.md in the folder. Every session in this folder reads it first.': 'Αποθηκεύεται ως CLAUDE.md στον φάκελο. Κάθε συνεδρία σε αυτόν τον φάκελο το διαβάζει πρώτα.',
  'For example: answer in Greek, run the tests after every change.': 'Για παράδειγμα: απάντα στα ελληνικά, τρέχε τα τεστ μετά από κάθε αλλαγή.',
  'Trust this workspace?': 'Να εμπιστευτείς αυτόν τον χώρο εργασίας;',
  'Clickwhisper can read, write or run files in this folder. Only continue if you trust this workspace.': 'Το Clickwhisper μπορεί να διαβάζει, να γράφει ή να εκτελεί αρχεία σε αυτόν τον φάκελο. Συνέχισε μόνο αν εμπιστεύεσαι αυτόν τον χώρο εργασίας.',
  'Trust workspace': 'Εμπιστοσύνη', 'Allow “Bypass permissions”': 'Να επιτρέπεται η «Παράκαμψη αδειών»',
  'Adds “Bypass permissions” to the permission modes. In that mode Clickwhisper changes files and runs commands without asking (dangerous commands still ask). Use it only in folders you can restore.': 'Προσθέτει την «Παράκαμψη αδειών» στις λειτουργίες. Σε αυτήν το Clickwhisper αλλάζει αρχεία και τρέχει εντολές χωρίς να ρωτά (για επικίνδυνες εντολές ρωτά ακόμα). Χρησιμοποίησέ τη μόνο σε φακέλους που μπορείς να επαναφέρεις.',
  'Trusted folders': 'Φάκελοι που εμπιστεύεσαι', 'No folders yet. Clickwhisper asks before it works in a folder for the first time.': 'Κανένας ακόμα. Το Clickwhisper ρωτά πριν δουλέψει σε έναν φάκελο για πρώτη φορά.',
  'Changed {name}': 'Αλλαγή {name}', 'Tasks': 'Εργασίες', 'Mode': 'Λειτουργία', 'Ask before edits': 'Ρώτα πριν από αλλαγές', 'Accept edits': 'Αποδοχή αλλαγών', 'Plan mode': 'Σχέδιο πρώτα',
  'Update tasks': 'Ενημέρωση εργασιών', 'Agent: {name}': 'Βοηθός: {name}', 'Carry out this plan?': 'Να εκτελεστεί αυτό το σχέδιο;',
  'Yes, and accept edits automatically': 'Ναι, και αποδοχή αλλαγών αυτόματα',
};

export function t(s: string, v: { name?: string; n?: number } = {}) {
  const out = (lang === 'el' && EL[s]) || s;
  return out.replace('{name}', v.name ?? '').replace('{n}', String(v.n ?? ''));
}
/** "1 chat" / "{n} chats", in the current language. */
export const count = (n: number, one: string, many: string) => (n === 1 ? t(one) : t(many, { n }));
/** A tool step written by the app ("Click at 412, 300 in Finder") in the current language; other steps stay as they are. */
export function step(s: string): string {
  if (lang !== 'el') return s;
  const inApp = (a?: string) => (a ? ` (${a})` : "");
  const fixed: Record<string, string> = {
    'Take a screenshot': 'Στιγμιότυπο οθόνης', 'List the open apps': 'Λίστα ανοιχτών εφαρμογών',
    'Take screenshots of the main display to see what is on it.': 'Στιγμιότυπα της κύριας οθόνης, για να δει τι υπάρχει.',
  };
  if (fixed[s]) return fixed[s];
  let m = /^(Click|Right-click|Double-click) at (\d+), (\d+)(?: in (.+))?$/.exec(s);
  if (m) return `${{ Click: 'Κλικ', 'Right-click': 'Δεξί κλικ', 'Double-click': 'Διπλό κλικ' }[m[1]]} στο ${m[2]}, ${m[3]}${inApp(m[4])}`;
  m = /^Scroll (up|down|left|right) at (\d+), (\d+)(?: in (.+))?$/.exec(s);
  if (m) return `Κύλιση ${{ up: 'πάνω', down: 'κάτω', left: 'αριστερά', right: 'δεξιά' }[m[1]]} στο ${m[2]}, ${m[3]}${inApp(m[4])}`;
  m = /^Type "([\s\S]*)"(?: in (.+))?$/.exec(s);
  if (m) return `Πληκτρολόγηση «${m[1]}»${inApp(m[2])}`;
  m = /^Press (\S+)(?: in (.+))?$/.exec(s);
  if (m) return `Πλήκτρο ${m[1]}${inApp(m[2])}`;
  m = /^(Created|Replaced) (.+) \((\d+) lines\)$/.exec(s);
  if (m) return `${m[1] === 'Created' ? 'Δημιουργία' : 'Αντικατάσταση'} ${m[2]} (${m[3]} γραμμές)`;
  m = /^Edited (.+) \(\+(\d+) −(\d+)\)$/.exec(s);
  if (m) return `Αλλαγή ${m[1]} (+${m[2]} −${m[3]})`;
  m = /^Ran (.+) → exit (\d+)$/.exec(s);
  if (m) return `Εκτέλεση ${m[1]} → κωδικός ${m[2]}`;
  if (s === 'Allowed automatically') return 'Επιτράπηκε αυτόματα';
  m = /^Allowed automatically: (.+)$/.exec(s);
  if (m) return `Επιτράπηκε αυτόματα: ${m[1]}`;
  m = /^Open (.+)$/.exec(s);
  if (m) return `Άνοιγμα ${m[1]}`;
  // A helper agent's tool title, sent as English text ("Read app.js").
  for (const [k, v] of Object.entries(EL)) {
    const at = k.indexOf('{name}');
    if (at > 0 && k.endsWith('{name}') && s.startsWith(k.slice(0, at)) && s.length > at) return v.replace('{name}', s.slice(at));
  }
  return s;
}
export const LANG_KEYS = Object.keys(EL); // for the self-check
