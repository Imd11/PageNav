# PageNav

PageNav is a Chrome extension that adds a lightweight floating outline to content-heavy web pages, helping users preview page structure and jump between sections quickly.

## Features

- Floating outline trigger on the right side of supported pages
- Hover or click to open the outline panel
- Automatic heading detection
- Section jump navigation
- Current section highlighting
- Theme support

## Local Development

```bash
npm install
npm run build
npm run package
```

## Verification

```bash
npm run test:unit
npm run test:outline
npm run build
```

Browser checks require Node.js 22+ and Chrome/Chromium. Set `CHROME_BIN` if the browser is installed outside the standard locations. Tests run in a temporary browser profile and await real navigation completion, including smooth scrolling and reduced-motion emulation.

### Navigation follow-up in 1.6.6

Window scroll input can take over navigation when it chains from a nested region. Pathname and query changes invalidate pending navigation and completed selections even when the outline signature stays unchanged; hash-only updates preserve the existing selection. Browser checks use a loopback HTTP fixture to exercise real SPA history changes.

### Navigation fix in 1.6.5

Heading navigation preserves signed scroll coordinates, including negative `scrollTop` in reverse-flow chat containers. It keeps the existing nearest-container behavior and 96px offset. Navigation retries remain bounded across rescans, failed jumps release stale selection, and independent panel/editor input does not interrupt body navigation. The fix does not change heading IDs, extraction, exports, sharing, permissions, or stored settings.

## Chrome Web Store Assets

Publishing materials are stored in:

- `docs/chrome-web-store/`

## Privacy Policy

The privacy policy source is stored at:

- `docs/chrome-web-store/privacy-policy.html`
