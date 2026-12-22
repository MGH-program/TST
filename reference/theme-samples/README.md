# Theme design references

These four HTML files are the original user-provided visual references. They are kept for design provenance and future editing only; the bot does not load them at runtime.

| File | Theme preset inspired by |
|---|---|
| `01-flat-bright.html` | Clean Light |
| `03-glassmorphism.html` | Midnight Blue |
| `06-neo-brutalism.html` | Graphite |
| `07-independent-creative-choice.html` | Deep Teal |

The fifth preset, **حالت فعلی**, is based on `../study-report-final.html` and preserves the original study-report appearance by default.

All five presets support both `dark` and `light` color modes. The runtime CSS tokens live in `src/theme-presets.js`; these reference documents are not dependencies and are not sent as part of `/theme`.
