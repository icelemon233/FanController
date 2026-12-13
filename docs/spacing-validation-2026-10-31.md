# Spacing validation — 2026-10-31

The approved 20 content-spacing roles are stored in `frontend/src/design/window-shell.json` and mapped by `spacing.ts` into component tokens, JSX gaps and CSS variables. Existing window dimensions, navigation, fonts and preference keys are retained.

The thermal card now stretches its body and both temperature backgrounds through the full card height. The cooling action row owns the 16px gap before its table. Shared card headers remove Ant Design's negative bottom margin, and device tables use the same 24px panel inset. Forms, choice labels, action groups, curve captions, help paragraphs and drawer footers use their respective roles. Settings dividers are drawn inside the 16px section gap.

## Verification

- `pnpm check`: type checking, Biome lint/format and all 46 frontend tests passed.
- `pnpm build` passed. The Windows host and worker were compiled into the isolated `artifacts/ui-spacing-20261031` directory; its UI resources were refreshed from the final production build.
- Ran `--ui-qa --qa-profile=spacing-20261031 --qa-width=1180 --qa-height=780 --qa-theme=dark --qa-page=home --qa-pinned=true`. Hardware readings and applied settings were explicitly simulated.
- Inspected the native window at 192 DPI, with WebView zoom 1 and renderer DPR 2, in dark and light themes.
- Measured cooling header → table 16px; sibling cards 16px; GPU background bottom → outer card bottom 0px; panel inset 24px; action groups 12px; button icon gap 4px; button inset 12px; list vertical inset 12px; table inline inset 12px; select inset 12px; dropdown gap 4px.
- Verified complete form-item gaps of 16px, curve captions at 8px, adjacent help paragraphs at 12px, and the drawer's final content → footer actions at 24px after scrolling to the end (subpixel rounding within 0.5px).
- Renderer viewport checks at 920×680 and 620×760 found no page or main-container horizontal overflow. Wide tables scroll within their own container. These are CSS viewport checks, not additional Windows DPI tests.

Measurements are retained in ignored `work/ui-qa/spacing-20261031/spacing-checks.json`. The QA instance exited through the application's normal restore-and-exit action. Pre-existing changes to `native/BrowserWindow.cs` and the earlier window-button validation document were preserved byte for byte. No installer or daily application profile was changed.
