# PageNav Review Test Instructions

## Single Purpose

PageNav adds a floating outline to content-heavy web pages so users can preview page structure and jump to sections quickly.

## How to test

1. Install the extension.
2. Open a public long-form article or documentation page.
3. Wait 1 to 3 seconds for automatic page analysis.
4. Move the cursor to the right side of the page.
5. A floating trigger should appear.
6. Hover over the trigger to open the outline panel.
7. Click an outline item to jump to the corresponding section.

## Recommended public test pages

- https://developer.chrome.com/docs/extensions/reference/
- https://developer.mozilla.org/en-US/docs/Web/JavaScript
- https://en.wikipedia.org/wiki/Chrome_extension

## Notes for reviewer

- The extension is designed for content-heavy pages with visible heading structure.
- It may hide itself on pages that do not contain enough usable headings.
- No sign-in or external account is required.
- No backend service is required.
