# Brand files

Everything the project uses for its look lives here. Change a file here, then run
`./build-extension-assets.sh` to rewrite the extension's PNG files in `extension/public/`.

| File | Used for |
|---|---|
| `mark-dark.svg`, `mark-light.svg` | The mark: a disc with a cut and an orange dot. Dark and light versions. |
| `wordmark-dark.svg`, `wordmark-light.svg` | The "clickwhisper." wordmark, for dark and light backgrounds. The README uses both. |
| `icon-16.png` … `icon-128.png` | The extension and toolbar icons. |
| `avatar-512.png` | Avatar for the bot or a GitHub profile. |
| `page-background.svg`, `panel-background.svg` | The soft backgrounds of the welcome page and the side panel. |
| `build-extension-assets.sh` | Copies and renders the files above into `extension/public/` (needs `rsvg-convert` and Python with Pillow). |
| `build-logo.py` | The generator used while designing the logo. It draws variants into `v2/` and needs Inter Display installed. The SVG files here are the final ones. |

## Colours

| Name | Hex | Use |
|---|---|---|
| Graphite | `#111214` | Dark background, text on light |
| Bone | `#EDEAE3` | Light background, text on dark |
| Signal orange | `#FF5A1F` | Accent on dark |
| Signal orange (light mode) | `#E5470F` | Accent on light |

## Type

The wordmark is set in Inter Display by Rasmus Andersson (https://rsms.me/inter/), SIL Open Font License 1.1. The
letters are converted to paths, so no font file is needed to show it.

## License

The files in this folder are original artwork for Clickwhisper, licensed under Apache-2.0 like the rest of the
project.
