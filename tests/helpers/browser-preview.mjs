import { preview } from "vite";

export async function startBrowserPreview(config = {}) {
  // Port 0 can pick a port Chrome blocks. Vite advances if this one is busy.
  const server = await preview({
    ...config,
    preview: { host: "127.0.0.1", port: 18173 },
  });
  return {
    base: `http://127.0.0.1:${server.httpServer.address().port}`,
    close: () => server.close(),
  };
}
