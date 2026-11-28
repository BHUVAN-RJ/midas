# Prototype check tools (no browser needed)

1. Logic checks (node, DOM stub): `node docs/primitives/grocery/prototype-check.js docs/mockups/grocery-2026-11-28.html`
2. Real clicks and screenshots in WebKit (WKWebView, macOS):

```
cd ~/Desktop/Midas/midas-worktrees/grocery/docs/primitives/grocery/tools && swiftc -O wk-shot.swift -o /tmp/wk-shot
/tmp/wk-shot <page.html> <out.png> <width> <height> "$(cat click-all-picks.js)"
```

Prints `result: buttons=48 wrong=0` and writes the PNG after the script runs. The 5th argument is
any JS; its value is printed. CSS transitions do not advance off-window: add
`document.querySelectorAll('*').forEach(...)`-free fix by setting `transition: none` on the element
before the snapshot when a toast or sheet must show.
