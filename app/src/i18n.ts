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
  'Use Chrome': 'Χρήση Chrome', 'Searching the web…': 'Αναζήτηση στο ίντερνετ…', 'Searched the web': 'Αναζήτηση στο ίντερνετ', 'Sources': 'Πηγές', '1 step': '1 βήμα', '{n} steps': '{n} βήματα', 'didn’t finish': 'δεν ολοκληρώθηκε',
  'Allow Clickwhisper on {name}?': 'Να επιτρέπεται το Clickwhisper στο {name};', 'Allow this step?': 'Να επιτρέπεται αυτό το βήμα;',
  'Allow': 'Να επιτρέπεται', 'Always for this site': 'Πάντα για αυτό το site', 'Deny': 'Άρνηση', 'Permission': 'Άδεια',
  'Allowed': 'Επιτράπηκε', 'Not allowed': 'Δεν επιτράπηκε', 'No answer, so not allowed': 'Χωρίς απάντηση, άρα όχι', 'this step': 'αυτό το βήμα',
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
  'Your chats and projects are stored only on this Mac. You have {name}.': 'Οι συνομιλίες και τα projects σου αποθηκεύονται μόνο σε αυτό το Mac. Έχεις {name}.',
  '1 project': '1 project', '{n} projects': '{n} projects', ' and ': ' και ',
  'Delete all chats': 'Διαγραφή όλων των συνομιλιών', 'Delete all chats? Projects stay. This can’t be undone.': 'Διαγραφή όλων των συνομιλιών; Τα projects μένουν. Δεν αναιρείται.',
  '{name}: only text files can be added here.': '{name}: εδώ μπαίνουν μόνο αρχεία κειμένου.', '{name} is larger than 5 MB.': 'Το {name} είναι πάνω από 5 MB.',
  '{name} is larger than 1 MB.': 'Το {name} είναι πάνω από 1 MB.', '{name} isn’t an image or a text file.': 'Το {name} δεν είναι εικόνα ή αρχείο κειμένου.',
};

export function t(s: string, v: { name?: string; n?: number } = {}) {
  const out = (lang === 'el' && EL[s]) || s;
  return out.replace('{name}', v.name ?? '').replace('{n}', String(v.n ?? ''));
}
/** "1 chat" / "{n} chats", in the current language. */
export const count = (n: number, one: string, many: string) => (n === 1 ? t(one) : t(many, { n }));
export const LANG_KEYS = Object.keys(EL); // for the self-check
