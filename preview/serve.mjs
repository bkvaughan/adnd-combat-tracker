// Serves the popover against a stand-in for the Owlbear SDK, so it can be
// looked at in a plain browser tab without a room: npm run preview:mock
// Add ?role=player to the address to see it as a player.
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

const here = fileURLToPath(new URL(".", import.meta.url));
const project = fileURLToPath(new URL("..", import.meta.url));
const port = 5198;

const server = await createServer({
  configFile: false,
  root: project,
  base: "/adnd-combat-tracker/",
  plugins: [
    react(),
    {
      // One tab stands in for both the popover and the background page.
      name: "preview-background",
      transformIndexHtml: {
        order: "pre",
        handler: (html) =>
          html.replace("</body>", '<script type="module" src="/src/background.ts"></script></body>'),
      },
    },
  ],
  resolve: { alias: { "@owlbear-rodeo/sdk": `${here}mock-obr.ts` } },
  server: { port, strictPort: true },
});
await server.listen();
console.log(`Preview: http://localhost:${port}/adnd-combat-tracker/index.html`);
