---
name: rizoma-guard
description: Rizoma Open Core stack rules, Tauri mobile constraints, and test preservation.
---

# Rizoma Guard

- Stack: TypeScript, Vite, Vanilla CSS (no React/Vue/Tailwind), Tauri 2.0 + Rust (SQLite/FTS5).
- Open Core: Apache 2.0 core works standalone; Pro modules (themes, fonts, PDF/EPUB export, 24h trial once per device / offline key with plan and expiry; no ads) stay isolated behind providers.
- Mobile WebView (Android/iOS): respect `WindowInsets`, touch, and IME composition.
- Preserve 100% pass rate of all existing Vitest and Rust tests.
