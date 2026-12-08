# OD Browser

OD Browser runs a real Chromium browser in a GitHub Codespace and streams its screen into this web interface. It is not an iframe.

## Start in GitHub Codespaces

1. Open this repository on GitHub.
2. Click **Code** → **Codespaces** → **Create codespace on main**.
3. Wait for the Codespace to finish creating. The devcontainer installs Node.js dependencies and Chromium automatically.
4. In the Codespaces terminal, run:
   \`\`\`bash
   npm start
   \`\`\`
5. Open the **Ports** tab. Port **3000** should appear. Keep its visibility set to **Private**.
6. Click the forwarded address for port 3000.

## Features

- Real headless Chromium, controlled by Playwright
- Remote screen streamed over WebSocket
- Multiple real browser tabs, including tabs opened by website popups
- Switch between tabs and close tabs
- Address bar searches with DuckDuckGo or accepts direct URLs
- Back, forward, reload and home
- Click and scroll inside the remote page
- Basic keyboard input and fullscreen view

## Important

- The browser is hosted by the Codespace, not your school laptop.
- Keep the Codespace running while browsing. Stopping it stops the browser.
- This prototype uses one shared browser session. It does not include per-user login or isolation.
- Some websites block headless/automated browsers, require sign-in, or restrict cloud IP addresses. No browser can guarantee every site will work. Search providers can also change their bot checks.
- School network filters can still block the Codespace or forwarded port.
- Keep port 3000 **Private**. Do not change it to Public or share the forwarded URL. This prototype must not be exposed publicly.
- The remote browser may reach sites available from its server environment; don't use it to bypass school rules or access restricted content.
