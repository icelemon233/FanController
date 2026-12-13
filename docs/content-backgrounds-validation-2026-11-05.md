# Content background validation — 2026-11-05

Ordinary cards, table headers and bodies, expanded rows and collapse sections now retain their parent background. The GPU temperature reading no longer adds a second decorative surface. Shared component tokens cover overview cards, device rows, fan tables, sensor details and content nested inside drawers. Controls, floating layers, selected channels and status feedback keep their semantic backgrounds. Layout and hardware-control logic are unchanged.

The maintained rule is recorded at the start of `docs/design.md` and in the Cinna shared UI and Windows theme references.

## Verification

- `pnpm check`: type checking, Biome lint/format and all 46 frontend tests passed.
- Production frontend, Windows host, worker and installer builds passed through `scripts/deliver.ps1`. All 16 shared delivery/release policy tests passed.
- Browser rendering at 1280 × 720 covered light/dark overview, active fan tables, expanded rows, fan settings, sensor details and editor drawers with simulated hardware. Computed backgrounds are transparent for ordinary modules; the light workspace remains `#FFFCF6`. Inputs and selected channels retain their intended backgrounds. Browser warning/error capture was empty.
- Screenshots and a computed-style audit are retained in ignored `work/ui-qa/surface-20261105/`.
- Packaged and actually installed applications passed their core/planner and WebView2 smoke checks using simulated ports. The native smoke environment reported 192 DPI; other physical DPI settings were not tested for this color-only change.
- Actual 1.0.7 → 1.0.8 → 1.0.7 serializers preserved the synthetic profile exactly. No production profile was used for the compatibility test.
- The existing current-user installation was upgraded to 1.0.8 after normal shutdown. Package hashes, installed files and the previous minimized state were verified. Version 1.0.7 is retained as the recovery baseline; `installers/` contains only the 1.0.8 setup executable.

The first elevation prompt ended and the service started without motherboard access. After the user requested another prompt, the application's existing “启用主板访问” flow was used to request Windows elevation again. After that prompt closed, the real UI still showed pending motherboard authorization. The setup drawer was left open for the user's next action. A connected service alone does not prove elevated hardware access; the reason for the uncompleted authorization remains unconfirmed.

Delivery evidence is in `.packaging/records/1.0.8-33f37eb9-18aa-459c-80e2-8d1bba571ffc/`. No installer behavior was changed, and no new full installer transaction or multi-DPI matrix was run.
