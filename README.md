# 🦜 Polly Alt

**AI-powered, context-aware, human-in-the-loop alt text for WordPress.**

Polly Alt generates accessible alt text options for your images using Gemini — but unlike a basic "run alt text through AI" tool, it understands that the *same image* often needs *different* alt text depending on where and how it's used. A photo used as a decorative header on one page and as a clickable link to a product on another should not get the same description. Polly Alt knows the difference, and writes accordingly.

Part of the [SeaMonster Studios](www.seamonsterstudios.com) suite of WordPress accessibility tools.

---

## Why Polly Alt?

Good alt text isn't just "describe the picture" — it depends on context:

- An image that's **wrapped in a link** needs alt text describing the link's *destination or purpose*, not just what's pictured.
- An image that's **purely decorative** shouldn't force a screen reader to announce anything at all.
- The **same image reused across multiple posts and pages** often deserves different alt text in each place, matching the surrounding content.

Polly Alt reads the actual context around each specific instance of an image — the surrounding paragraphs, whether it's inside a link, where that link goes — and generates alt text tailored to that one usage, while leaving every other usage of the same image untouched.

## Features

- **Context-aware generation** — pulls surrounding text and link destinations into the prompt sent to Gemini, so suggestions actually fit where the image is used.
- **Per-instance alt text** — the same image can have different alt text on different pages/posts. Pick which usage you're editing from a built-in instance picker when an image appears in more than one place.
- **Multi-editor support** — works with the block editor (Gutenberg), Elementor, and Classic Editor/TinyMCE content.
- **Decorative image marking** — flag purely visual images so assistive tech skips them, per WCAG guidance.
- **Functional vs. visual awareness** — the instance picker flags which usages are links (where alt text is essential) versus purely visual placements (where it's still important, just lower-stakes).
- **Pre-publish compliance checks** — Gutenberg and Elementor publish guards that catch images missing alt text before you ship the page, with a guided walkthrough to fix them.
- **"Make It Fit"** — one click to tighten up alt text that runs past the recommended length.
- **Global + per-page defaults** — sets a sensible site-wide default alt text without clobbering alt text you've deliberately customized for a specific page.

## Requirements

- WordPress 6.0+
- PHP 7.4+
- A [Gemini API key](https://ai.google.dev/) (free tier available)
- Works alongside Elementor and/or the Classic Editor plugin if you use them — neither is required for core functionality

## Installation

1. Download or clone this repository into `wp-content/plugins/polly-alt`
2. Activate **Polly Alt** from the WordPress admin Plugins screen
3. Go to **Settings → Polly Alt** and add your Gemini API key
4. Open the Media Library (switch to List View to see the Alt Text column and generation buttons), or edit an image directly inside a post/page, and click **Preview and Generate**

## How it works, briefly

When you click Generate on an image that's used in more than one place, Polly Alt scans your site for every usage of that attachment — Gutenberg blocks, Elementor widgets, and raw `<img>` tags in Classic content — and lets you pick which specific usage you're writing alt text for. It pulls the real surrounding paragraph text and link destination for that usage, sends it to Gemini along with the image, and writes the result back to *that specific instance* (the actual block/widget markup for that one post), not just a single global value.

## Contributing

**This is very much meant to become a real community project, and contributions of all sizes are genuinely welcome** — bug fixes, new page-builder support, translations, documentation, tests, or just filing a well-written issue.

### Getting started

1. Fork the repo and clone your fork
2. Create a branch for your change: `git checkout -b fix/short-description`
3. Make your change
4. Open a pull request against `main`, describing what you changed and why

### Good first areas to dig into

- **Page builder support** — Gutenberg, Elementor, and Classic/TinyMCE are covered; support for other builders (Divi, Beaver Builder, Bricks, etc.) would be a great addition and follows a pretty established pattern in the codebase (a scan function + a matching save function per content type).
- **Testing** — the plugin doesn't yet have an automated test suite. PHPUnit coverage for the scan/save logic, especially around the per-instance occurrence counting, would catch regressions early.
- **Internationalization** — translation-ready strings and new `.po`/`.mo` translations are always useful.
- **Accessibility review of the plugin's own UI** — a plugin about accessibility should hold itself to the same standard everywhere, including its admin screens.
- **Documentation** — expanding inline code comments, or a proper `/docs` folder for anyone extending the plugin.

### Code style

- PHP follows [WordPress Coding Standards](https://developer.wordpress.org/coding-standards/wordpress-coding-standards/) where practical.
- Please sanitize/escape anything touching user input or output, consistent with the rest of the codebase (`sanitize_text_field`, `esc_attr`, nonces on every AJAX action, capability checks on anything that writes data).
- Keep PRs focused — a pull request that does one clear thing is much easier to review (and merge!) than one that bundles several unrelated changes.

### Reporting bugs

Open an issue with:
- What you expected to happen, and what actually happened
- Which editor you were using (Gutenberg / Elementor / Classic)
- Your WordPress and PHP versions
- Any relevant console or `debug.log` output, if you have it — this project has a habit of surfacing genuinely subtle bugs, and a real error message saves everyone a lot of guessing

## Roadmap

- [ ] Broader page builder support beyond Gutenberg/Elementor/Classic
- [ ] Automated test coverage
- [ ] Additional AI provider options alongside Gemini

## License

Licensed under the [GPLv2 (or later)](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html) — in keeping with the spirit of WordPress itself: free for anyone to use, study, modify, and share.

## Credits

Built by [SeaMonster Studios](seamonsterstudios.com) as part of its suite of WordPress accessibility tools.

---

*Found this useful? Star the repo, open an issue, or send a PR — all of it helps.*
